// The built-in engine's model choices (files and checksums live in src-tauri/src/ai.rs). Pure.
export type BuiltinModel = "fast" | "quality";

export interface BuiltinModelInfo {
  id: BuiltinModel;
  name: string;
  detail: string;
  /** RAM the model runs well with. */
  ramGb: number;
}

/** Both Apache-2.0, so they may ship with a paid app. */
export const BUILTIN_MODELS: readonly BuiltinModelInfo[] = [
  { id: "fast", name: "Hızlı", detail: "Qwen3.5 4B · daha az bellek, daha hızlı yanıt", ramGb: 8 },
  { id: "quality", name: "Kaliteli", detail: "Qwen3 8B · daha büyük ama önceki nesil, daha yavaş", ramGb: 16 },
];

const GB = 1024 ** 3;

/** Suggested on every PC: in a Turkish lecture test the newer 4B made fewer mistakes than the 8B, about six times faster on a 6 GB card. */
export const SUGGESTED_MODEL: BuiltinModel = "fast";

/** 2497281120 -> "2,3 GB" */
export const formatGb = (bytes: number): string =>
  `${(bytes / GB).toLocaleString("tr-TR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`;

export const modelName = (id: BuiltinModel): string => BUILTIN_MODELS.find((m) => m.id === id)?.name ?? id;
