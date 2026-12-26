import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The Pi startup gate probes these by provider thread; without an index each miss scans both.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_nodes_native_gate_idx
    ON orchestration_v2_projection_nodes(provider_thread_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_native_gate_idx
    ON orchestration_v2_projection_turn_items(provider_thread_id)
  `;
});
