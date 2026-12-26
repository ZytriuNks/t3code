import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runForkMigrations } from "./ForkMigrations.ts";
import ThreadLifecycleRecords from "./ForkMigrations/ThreadLifecycleRecords.ts";
import ThreadOwnershipIndex from "./ForkMigrations/ThreadOwnershipIndex.ts";
import {
  checkMigrationHistory,
  hasPendingMigrations,
  migrationManifest,
  runMigrations,
} from "./Migrations.ts";

const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  return rows.map((row) => [row.migration_id, row.name] as const);
});

const forkHistory = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql<{ readonly name: string }>`
    SELECT name FROM fork_sql_migrations ORDER BY name
  `).map((row) => row.name);
});

const expectedForkHistory = [
  "ConfirmedSessionExits",
  "NativeSessionEvidenceIndexes",
  "NativeSessionGateIndexes",
  "PendingTurnStartIndex",
  "ThreadLifecycleRecords",
  "ThreadOwnershipIndex",
];

// What a fork build before the v0.1.4 sync left behind.
const writeLegacyForkDatabase = Effect.fn(function* (last: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* runMigrations({ toMigrationInclusive: 67 });
  yield* ThreadOwnershipIndex;
  yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (68, 'ThreadOwnershipIndex')`;
  if (last < 69) return;
  yield* ThreadLifecycleRecords;
  yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (69, 'ThreadLifecycleRecords')`;
  if (last < 70) return;
  yield* sql`CREATE TABLE legacy_canonical_assistant_messages (thread_id TEXT NOT NULL)`;
  yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (70, 'LegacyCanonicalAssistantMessages')`;
});

it.effect("records fork migrations by name without taking upstream ids", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    assert.deepStrictEqual(yield* history, migrationManifest);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
    assert.deepStrictEqual(yield* runMigrations(), []);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("reports pending fork migrations even when the upstream ledger is current", () =>
  Effect.gen(function* () {
    const latest = migrationManifest.at(-1)![0];
    yield* runMigrations({ toMigrationInclusive: latest });
    assert.isTrue(yield* hasPendingMigrations());
    assert.deepStrictEqual(yield* runMigrations(), []);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
    assert.isFalse(yield* hasPendingMigrations());
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("upgrades Exp history at upstream 72 without replaying named fork migrations", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 72 });
    yield* runForkMigrations();
    assert.deepStrictEqual(
      yield* history,
      migrationManifest.filter(([id]) => id <= 72),
    );
    const before = yield* sql`SELECT name, executed_at FROM fork_sql_migrations ORDER BY name`;
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
    yield* sql`
      INSERT INTO orchestration_v2_thread_deletions (
        thread_id, project_id, operation_root_thread_id, deleted_at, command_id, scope, payload_json
      ) VALUES ('exp-kept', 'project', 'exp-kept', '2026-11-05', 'delete', 't3_only', '{}')
    `;

    const executed = yield* runMigrations();

    assert.deepStrictEqual(
      executed.map(([id]) => id),
      migrationManifest.filter(([id]) => id > 72).map(([id]) => id),
    );
    assert.deepStrictEqual(yield* history, migrationManifest);
    assert.deepStrictEqual(
      yield* sql`SELECT name, executed_at FROM fork_sql_migrations ORDER BY name`,
      before,
    );
    assert.deepStrictEqual(yield* sql`SELECT thread_id FROM orchestration_v2_thread_deletions`, [
      { thread_id: "exp-kept" },
    ]);
    assert.deepStrictEqual(yield* runMigrations(), []);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect.each([68, 69])("checks the short legacy fork tail through %i without writing", (last) =>
  Effect.gen(function* () {
    yield* writeLegacyForkDatabase(last);
    const rows = (yield* history).map(([id, name]) => ({ id, name }));
    assert.equal(checkMigrationHistory(rows).latest, 67);
    assert.isString(checkMigrationHistory(rows.filter(({ id }) => id !== 67)).reason);
    assert.isString(checkMigrationHistory(rows.filter(({ id }) => id !== 55)).reason);
    assert.equal((yield* history).at(-1)?.[0], last);
    yield* runMigrations();
    assert.deepStrictEqual(yield* history, migrationManifest);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("rolls back a failed fork step and resumes only the missing migrations", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 130 });
    yield* sql`CREATE TABLE fork_sql_migrations(name TEXT PRIMARY KEY, executed_at TEXT NOT NULL)`;
    yield* sql`CREATE TRIGGER fail_fourth BEFORE INSERT ON fork_sql_migrations
      WHEN NEW.name = 'NativeSessionGateIndexes' BEGIN SELECT RAISE(ABORT, 'test failure'); END`;
    assert.equal((yield* Effect.exit(runMigrations()))._tag, "Failure");
    assert.deepStrictEqual(yield* history, migrationManifest);
    const before = yield* sql`SELECT * FROM fork_sql_migrations ORDER BY name`;
    assert.lengthOf(before, 3);
    assert.lengthOf(yield* sql`SELECT 1 FROM sqlite_schema WHERE name LIKE '%_native_gate_idx'`, 0);
    yield* sql`DROP TRIGGER fail_fourth`;
    assert.isTrue(yield* hasPendingMigrations());
    assert.deepStrictEqual(yield* runMigrations(), []);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
    assert.lengthOf(yield* sql`SELECT 1 FROM sqlite_schema WHERE name LIKE '%_native_gate_idx'`, 2);
    assert.deepStrictEqual(
      yield* sql`SELECT * FROM fork_sql_migrations WHERE name IN ('ConfirmedSessionExits','ThreadOwnershipIndex','ThreadLifecycleRecords') ORDER BY name`,
      before,
    );
    yield* sql`PRAGMA query_only = ON`;
    assert.deepStrictEqual(yield* runMigrations(), []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("moves fork rows off upstream ids and then runs upstream 068+", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* writeLegacyForkDatabase(70);
    assert.equal(
      checkMigrationHistory((yield* history).map(([id, name]) => ({ id, name }))).latest,
      67,
    );
    yield* sql`
      INSERT INTO orchestration_v2_thread_deletions (
        thread_id, project_id, operation_root_thread_id, deleted_at, command_id, scope, payload_json
      ) VALUES ('kept', 'project', 'kept', '2026-10-27', 'delete', 't3_only', '{}')
    `;

    const executed = yield* runMigrations();

    assert.deepStrictEqual(
      executed.map(([id]) => id),
      migrationManifest.filter(([id]) => id >= 68).map(([id]) => id),
    );
    assert.deepStrictEqual(yield* history, migrationManifest);
    assert.deepStrictEqual(yield* forkHistory, expectedForkHistory);
    assert.lengthOf(
      yield* sql`SELECT name FROM sqlite_master WHERE name = 'legacy_canonical_assistant_messages'`,
      0,
    );
    // Existing lifecycle records survive because their migration is not run again.
    assert.lengthOf(yield* sql`SELECT thread_id FROM orchestration_v2_thread_deletions`, 1);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("refuses to move fork rows mixed with upstream rows on the same ids", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 67 });
    yield* sql`
      INSERT INTO effect_sql_migrations (migration_id, name) VALUES
        (68, 'ThreadOwnershipIndex'),
        (69, 'ThreadMessageSearch')
    `;
    const mixedRows = (yield* history).map(([id, name]) => ({ id, name }));
    assert.isString(checkMigrationHistory(mixedRows).reason);
    const exit = yield* Effect.exit(runMigrations());
    assert.isTrue(exit._tag === "Failure");
    assert.deepStrictEqual(
      (yield* history).filter(([id]) => id >= 68),
      [
        [68, "ThreadOwnershipIndex"],
        [69, "ThreadMessageSearch"],
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
