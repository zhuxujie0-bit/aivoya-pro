import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    // Fallback so a fresh clone without .env still resolves.
    url: process.env.DATABASE_URL ?? "file:./dev.db",
  },
  migrations: {},
});
