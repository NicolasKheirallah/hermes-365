import type { ReactNode } from "react";
import {
  FluentProvider,
  teamsDarkTheme,
  teamsHighContrastTheme,
  teamsLightTheme,
  type Theme,
} from "@fluentui/react-components";

export type TeamsThemeMode = "default" | "dark" | "contrast";

export function resolveTeamsTheme(mode: TeamsThemeMode): Theme {
  switch (mode) {
    case "dark":
      return teamsDarkTheme;
    case "contrast":
      return teamsHighContrastTheme;
    case "default":
    default:
      return teamsLightTheme;
  }
}

export interface HermesThemeProviderProps {
  themeMode: TeamsThemeMode;
  children: ReactNode;
}

export function HermesThemeProvider({ themeMode, children }: HermesThemeProviderProps) {
  return (
    <FluentProvider
      theme={resolveTeamsTheme(themeMode)}
      style={{ height: "100vh", width: "100vw", overflow: "hidden" }}
    >
      {children}
    </FluentProvider>
  );
}
