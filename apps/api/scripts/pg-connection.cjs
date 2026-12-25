"use strict";

// Turns a PostgreSQL URL into libpq environment variables, so the password never
// appears in a process argument list. Prisma's "schema" parameter is returned
// separately because libpq does not understand it.
function parseDatabaseUrl(value, name) {
    let url;
    try {
        url = new URL(value ?? "");
        if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error();
    } catch {
        throw new Error(`${name} must be a valid PostgreSQL URL`);
    }
    const database = decodeURIComponent(url.pathname.slice(1));
    if (!url.hostname || !database)
        throw new Error(`${name} must include a host and a database name`);

    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^PG[A-Z]+$/.test(key)) delete env[key];
    env.PGHOST = url.hostname.replace(/^\[|\]$/g, "");
    env.PGPORT = url.port || "5432";
    env.PGDATABASE = database;
    if (url.username) env.PGUSER = decodeURIComponent(url.username);
    if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
    for (const [parameter, variable] of [
        ["sslmode", "PGSSLMODE"],
        ["sslrootcert", "PGSSLROOTCERT"],
        ["sslcert", "PGSSLCERT"],
        ["sslkey", "PGSSLKEY"],
    ]) {
        const setting = url.searchParams.get(parameter);
        if (setting) env[variable] = setting;
    }
    return { env, database, schema: url.searchParams.get("schema") || "public" };
}

module.exports = { parseDatabaseUrl };
