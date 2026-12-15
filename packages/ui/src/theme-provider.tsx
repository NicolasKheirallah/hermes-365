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
    default:
      return teamsLightTheme;
  }
}

export interface HermesThemeProviderProps {
  themeMode: TeamsThemeMode;
  children: ReactNode;
}

// Module-level so every render passes a stable style object. 100% (not
// 100vh/100vw) so mobile Teams webviews and browser chrome resizing never
// create a phantom second scrollbar or jump the shell.
const providerStyle = { height: "100%", width: "100%", overflow: "hidden" } as const;

export function HermesThemeProvider({ themeMode, children }: HermesThemeProviderProps) {
  return (
    <FluentProvider theme={resolveTeamsTheme(themeMode)} style={providerStyle}>
      {children}
    </FluentProvider>
  );
}
