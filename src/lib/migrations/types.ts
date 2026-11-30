import type { Client } from "@libsql/client";

export interface Migration {
  version: number;
  name: string;
  up: (client: Client) => Promise<void>;
}
