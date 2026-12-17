export type PanelPromptOrigin = "model" | "fixture";

export function readPanelPromptOrigin(value: unknown): PanelPromptOrigin | null {
  return value === "model" || value === "fixture" ? value : null;
}

export function panelPromptOriginLabel(origin: PanelPromptOrigin | null | undefined): string | undefined {
  if (origin === "model") return "Model-generated";
  if (origin === "fixture") return "Fixture-backed";
}
