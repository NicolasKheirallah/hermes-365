import { randomUUID } from "node:crypto";
import type { NextFunction, Response } from "express";
import { AuthenticationError, type EntraJwtVerifier, type VerifiedPrincipal } from "@hermes365/auth";
import type { Hermes365Store } from "@hermes365/persistence";
import type { AuthenticatedRequest } from "./context.js";

/**
 * Entra auth guards + rate limiting extracted from createApiContext:
 * principal accessors, the fixed-window rate limiter (60s sweep), the
 * bearer-verification middleware, and role-rank authorization middleware
 * with denied-access auditing. Pure collaborator: createApiContext wires
 * it with jwtVerifier/store and its handleError (injected to avoid a
 * runtime import cycle with context.ts).
 */
export interface AuthGuardsDeps {
  jwtVerifier: EntraJwtVerifier;
  store: Hermes365Store;
  onAuthError: (err: unknown, res: Response, correlationId?: string) => void;
}

export interface AuthGuards {
  oidOf: (req: AuthenticatedRequest) => string;
  tenantOf: (req: AuthenticatedRequest) => string;
  requireEntraAuth: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>;
  requireRole: (
    minRole: VerifiedPrincipal["role"],
  ) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireOwner: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  requireCollaborator: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  rateLimitExceeded: (map: Map<string, { count: number; resetAt: number }>, key: string, limit: number) => boolean;
}

const ROLE_RANK: Record<VerifiedPrincipal["role"], number> = {
  viewer: 1,
  collaborator: 2,
  owner: 3,
};

export function createAuthGuards(deps: AuthGuardsDeps): AuthGuards {
  const oidOf = (req: AuthenticatedRequest): string => {
    if (!req.principal) throw new AuthenticationError("Missing authenticated principal");
    return req.principal.oid;
  };
  const tenantOf = (req: AuthenticatedRequest): string => {
    if (!req.principal) throw new AuthenticationError("Missing authenticated principal");
    return req.principal.tenantId;
  };

  const sweepWindowMap = (map: Map<string, { count: number; resetAt: number }>): void => {
    const now = Date.now();
    for (const [key, entry] of map) {
      if (now > entry.resetAt) map.delete(key);
    }
  };
  const hits = new Map<string, { count: number; resetAt: number }>();
  const oidHits = new Map<string, { count: number; resetAt: number }>();
  const sweepTimer = setInterval(() => {
    sweepWindowMap(hits);
    sweepWindowMap(oidHits);
  }, 60_000);
  sweepTimer.unref?.();
  const rateLimitExceeded = (
    map: Map<string, { count: number; resetAt: number }>,
    key: string,
    limit: number,
  ): boolean => {
    const now = Date.now();
    if (map.size > 5_000) sweepWindowMap(map);
    const entry = map.get(key);
    if (!entry || now > entry.resetAt) {
      map.set(key, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };

  const requireEntraAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      req.principal = await deps.jwtVerifier.verifyBearerHeader(req.headers.authorization);
      if (rateLimitExceeded(oidHits, req.principal.oid.toLowerCase(), 300)) {
        res.status(429).json({ error: "Rate limit exceeded" });
        return;
      }
      next();
    } catch (err) {
      deps.onAuthError(err, res, req.correlationId);
    }
  };

  const requireRole =
    (minRole: VerifiedPrincipal["role"]) =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      const role = req.principal?.role ?? "viewer";
      if ((ROLE_RANK[role] ?? 0) < ROLE_RANK[minRole]) {
        deps.store.appendAuditEvent({
          correlationId: req.correlationId ?? randomUUID(),
          actorOid: req.principal?.oid ?? "unknown",
          tenantId: req.principal?.tenantId ?? "unknown",
          action: "authz.role_denied",
          target: `${req.method} ${req.path}`,
          outcome: "denied",
          metadata: { requiredRole: minRole, actualRole: role },
        });
        res.status(403).json({ error: `${minRole} role required for this operation` });
        return;
      }
      next();
    };
  const requireOwner = requireRole("owner");
  const requireCollaborator = requireRole("collaborator");

  return { oidOf, tenantOf, requireEntraAuth, requireRole, requireOwner, requireCollaborator, rateLimitExceeded };
}
