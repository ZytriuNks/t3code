import * as ThreadOwnership from "../src/orchestration-v2/ThreadOwnership.ts";
import * as ThreadLifecycleGuard from "../src/orchestration-v2/ThreadLifecycleGuard.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ThreadLifecycleResources from "../src/orchestration-v2/ThreadLifecycleResources.ts";
import { makeThread, threadCreatedEvent } from "./PersistenceFixtures.ts";

import * as SqlitePersistence from "../src/persistence/Sqlite.ts";
import * as CommandReceiptStore from "../src/orchestration-v2/CommandReceiptStore.ts";
import * as EffectOutbox from "../src/orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import * as EventStore from "../src/orchestration-v2/EventStore.ts";
import * as ProjectionMaintenance from "../src/orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ProjectionReplay from "./ProjectionReplay.ts";

// Terminal and preview tests need the same ownership and cleanup checks as a live thread.
export function layerForResourceThreads(...ids: string[]) {
  const seed = Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      for (const id of ids) {
        yield* store.apply(threadCreatedEvent(`fixture:${id}`, makeThread(ThreadId.make(id), now)));
      }
    }),
  );
  return ThreadLifecycleResources.layer.pipe(
    Layer.provide(seed.pipe(Layer.provide(ProjectionStore.layer))),
    Layer.provide(Layer.merge(SqlitePersistence.layerMemory, NodeCrypto.layerDigest)),
    Layer.orDie,
    Layer.fresh,
  );
}

export function makePersistenceLayers() {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerEventStore = EventStore.layer.pipe(Layer.provideMerge(layerDatabase));
  const layerProjectionStore = ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provideMerge(layerDatabase),
  );
  const layerStores = Layer.mergeAll(layerDatabase, layerEventStore, layerProjectionStore);
  const layerEventSink = EventSink.layer.pipe(Layer.provide(layerStores));
  const layerEffectOutbox = EffectOutbox.layer.pipe(Layer.provide(layerDatabase));
  const layerCommandReceiptStore = CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase));
  const layerProjectionMaintenance = ProjectionMaintenance.layer.pipe(Layer.provide(layerDatabase));
  const layerProjectionReplay = ProjectionReplay.layer.pipe(Layer.provide(layerStores));

  const layerAll = Layer.mergeAll(
    ThreadOwnership.layer.pipe(Layer.provide(layerProjectionStore)),
    ThreadLifecycleGuard.layer.pipe(Layer.provide(layerDatabase)),
    layerStores,
    layerEventSink,
    layerEffectOutbox,
    layerCommandReceiptStore,
    IdAllocator.layer,
    layerProjectionMaintenance,
    layerProjectionReplay,
  ).pipe(Layer.provide(NodeCrypto.layerSecureRandom));

  return {
    layerDatabase,
    layerStores,
    layerEventSink,
    layerEffectOutbox,
    layerCommandReceiptStore,
    layerProjectionMaintenance,
    layerProjectionReplay,
    layerAll,
  };
}
