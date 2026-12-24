"use strict";

// Usage: node scripts/backup-db.cjs <output-file>
// Source: DATABASE_URL (environment or apps/api/.env). Needs pg_dump on PATH,
// at least as new as the server.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseDatabaseUrl } = require("./pg-connection.cjs");

require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });

function main() {
    const args = process.argv.slice(2);
    if (args.length !== 1 || args[0].startsWith("-"))
        throw new Error("Usage: node scripts/backup-db.cjs <output-file>");
    const output = path.resolve(args[0]);
    const repository = path.resolve(__dirname, "../../..");
    const relative = path.relative(repository, output);
    if (!relative.startsWith("..") && !path.isAbsolute(relative))
        throw new Error("Write the backup outside the repository: it contains personal data");

    const { env, schema } = parseDatabaseUrl(process.env.DATABASE_URL, "DATABASE_URL");
    // Fails if the file exists; keeps the dump readable by the owner only.
    fs.closeSync(fs.openSync(output, "wx", 0o600));
    const result = spawnSync(
        "pg_dump",
        [
            "--format=custom",
            "--no-owner",
            "--no-privileges",
            `--schema=${schema}`,
            // Extensions created by the migrations are not part of a schema dump.
            "--extension=unaccent",
            "--extension=pg_trgm",
            `--file=${output}`,
        ],
        { env, stdio: "inherit" },
    );
    if (result.error || result.status !== 0) {
        fs.rmSync(output, { force: true });
        throw new Error(
            result.error
                ? `Could not run pg_dump (${result.error.code})`
                : "pg_dump failed; no backup was kept",
        );
    }
    console.log(`Backup of schema "${schema}" written to ${output}`);
}

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
