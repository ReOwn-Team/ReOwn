module.exports = {
    rootDir: ".",
    setupFiles: ["<rootDir>/tests/setup-env.cjs"],
    // A regex (not a glob) so checkouts under dot-directories still find tests.
    testRegex: ["[\\\\/]tests[\\\\/].*\\.spec\\.ts$"],
    transform: {
        "^.+\\.(t|j)s$": [
            "ts-jest",
            {
                tsconfig: "<rootDir>/tsconfig.test.json",
            },
        ],
    },
    testEnvironment: "node",
    moduleFileExtensions: ["js", "json", "ts"],
};
