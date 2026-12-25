"use strict";
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readdirSync, existsSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { Pool } = require("pg");

// Never accepts a configured/remote URL; owns the temporary cluster it stops.
async function withPostgres(run) {
    const directory = mkdtempSync(path.join(tmpdir(), "reown-read-models-"));
    const data = path.join(directory, "data");
    let started = false;
    let pool;
    const command = (name, args) => {
        const result = spawnSync(name, args, { encoding: "utf8", timeout: 30000 });
        if (result.status !== 0) throw new Error(`${name} failed: ${result.stderr || result.error}`);
    };
    try {
        const port = await new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => {
                const port = server.address().port;
                server.close(error => error ? reject(error) : resolve(port));
            });
        });
        command("initdb", ["-D", data, "-U", "reown_test", "-A", "trust", "--no-locale", "-E", "UTF8"]);
        command("pg_ctl", ["-D", data, "-l", path.join(directory, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port} -k ${directory}`, "-w", "start"]);
        started = true;
        const url = `postgresql://reown_test@127.0.0.1:${port}/postgres`;
        pool = new Pool({ connectionString: url });
        const migrations = path.resolve(__dirname, "../../prisma/migrations");
        for (const name of readdirSync(migrations).sort()) {
            const file = path.join(migrations, name, "migration.sql");
            if (existsSync(file)) await pool.query(readFileSync(file, "utf8"));
        }
        return await run({ pool, url });
    } finally {
        await pool?.end();
        if (started) command("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
        rmSync(directory, { recursive: true, force: true });
    }
}
module.exports = { withPostgres };
