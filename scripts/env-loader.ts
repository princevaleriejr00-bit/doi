import { config } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function loadEnvFiles(): void {
  const cwd = process.cwd();
  const envLocal = resolve(cwd, ".env.local");
  const envDefault = resolve(cwd, ".env");

  if (existsSync(envLocal)) {
    config({ path: envLocal });
  }
  if (existsSync(envDefault)) {
    config({ path: envDefault, override: false });
  }
}
