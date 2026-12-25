"use strict";

// Usage: node scripts/restore-db.cjs <backup-file> [--confirm-non-empty]
// Target: RESTORE_DATABASE_URL (never DATABASE_URL, to avoid restoring over the
// running database by accident). Needs pg_restore on PATH.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Client } = require("pg");
const { parseDatabaseUrl } = require("./pg-connection.cjs");

const CONFIRM = "--confirm-non-empty";

// Tables, views, sequences, types and functions that no extension owns.
const COUNT_USER_OBJECTS = `
    SELECT count(*)::int AS count FROM (
        SELECT c.oid, 'pg_class'::regclass AS catalog, c.relnamespace AS namespace
          FROM pg_class c
        UNION ALL
        SELECT p.oid, 'pg_proc'::regclass, p.pronamespace FROM pg_proc p
        UNION ALL
        SELECT t.oid, 'pg_type'::regclass, t.typnamespace FROM pg_type t
         WHERE t.typtype IN ('e', 'd')
    ) AS objects
    JOIN pg_namespace n ON n.oid = objects.namespace
    WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
      AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
           WHERE d.classid = objects.catalog AND d.objid = objects.oid AND d.deptype = 'e'
      )`;

function pgRestore(args, env) {
    const result = spawnSync("pg_restore", args, {
        env,
        stdio: ["ignore", "pipe", "inherit"],
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) throw new Error(`Could not run pg_restore (${result.error.code})`);
    if (result.status !== 0) throw new Error("pg_restore failed; the target was not changed");
    return result.stdout;
}

async function countUserObjects(env) {
    const client = new Client({
        connectionString: process.env.RESTORE_DATABASE_URL,
        connectionTimeoutMillis: 10000,
    });
    try {
        await client.connect();
        return (await client.query(COUNT_USER_OBJECTS)).rows[0].count;
    } catch (error) {
        throw new Error(`Could not inspect the target database ${env.PGDATABASE} (${error.code ?? "CONNECTION_FAILED"})`);
    } finally {
        await client.end().catch(() => {});
    }
}

async function main() {
    const args = process.argv.slice(2);
    const confirmed = args.includes(CONFIRM);
    const files = args.filter((argument) => argument !== CONFIRM);
    if (files.length !== 1 || files[0].startsWith("-"))
        throw new Error(`Usage: node scripts/restore-db.cjs <backup-file> [${CONFIRM}]`);
    const file = path.resolve(files[0]);
    if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);

    const { env, database } = parseDatabaseUrl(
        process.env.RESTORE_DATABASE_URL,
        "RESTORE_DATABASE_URL",
    );
    const existing = await countUserObjects(env);
    if (existing > 0 && !confirmed)
        throw new Error(
            `Target database ${database} on ${env.PGHOST}:${env.PGPORT} is not empty (${existing} objects). ` +
                `Restoring replaces the objects in the backup. Re-run with ${CONFIRM} to continue.`,
        );

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "reown-restore-"));
    try {
        // The "public" schema already exists in every database, so skip its entry.
        const list = path.join(directory, "contents.list");
        fs.writeFileSync(
            list,
            pgRestore(["--list", file], env)
                .split("\n")
                .filter((line) => !/ (SCHEMA - public|COMMENT - SCHEMA public) /.test(line))
                .join("\n"),
        );
        pgRestore(
            [
                `--dbname=${database}`,
                `--use-list=${list}`,
                "--single-transaction",
                "--exit-on-error",
                "--no-owner",
                "--no-privileges",
                ...(existing > 0 ? ["--clean", "--if-exists"] : []),
                file,
            ],
            env,
        );
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
    console.log(`Restored ${file} into ${database}`);
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
