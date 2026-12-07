import type { Client } from "@libsql/client";
import type { Migration } from "./types";

export const v007DrawingPromptsSource: Migration = {
  version: 7,
  name: "007_drawing_prompts_source",
  async up(client: Client) {
    const info = await client.execute("PRAGMA table_info(drawing_prompts)");
    const hasSource = info.rows.some((r) => String(r.name) === "source");
    if (!hasSource) {
      await client.execute(
        "ALTER TABLE drawing_prompts ADD COLUMN source TEXT NOT NULL DEFAULT 'seed'"
      );
    }

    await client.execute(
      `CREATE INDEX IF NOT EXISTS idx_drawing_prompts_source
       ON drawing_prompts(source, id)`
    );
  },
};
