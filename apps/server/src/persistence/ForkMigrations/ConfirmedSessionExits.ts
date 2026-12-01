import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE orchestration_v2_confirmed_session_exits (
      provider_session_id TEXT PRIMARY KEY,
      attachment_keys_json TEXT NOT NULL
    )
  `;
});
