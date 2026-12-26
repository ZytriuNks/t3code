import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS orchestration_v2_pending_turn_start_idx
    ON orchestration_v2_effect_outbox(available_at, created_at, effect_id)
    WHERE status = 'pending' AND effect_type = 'provider-turn.start'`;
});
