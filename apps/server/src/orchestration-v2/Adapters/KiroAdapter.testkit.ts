import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { KiroSettings } from "@t3tools/provider-kiro/settings";
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapterRegistry from "../ProviderAdapterRegistry.ts";
import type { ProviderReplayGate } from "@t3tools/provider-testing/replayGate";
import type { OrchestratorV2ProviderReplayHarness } from "../../../testkit/ProviderReplayHarness.ts";
import {
  type AcpReplayTranscript,
  AcpReplayTranscriptDecodeError,
  decodeAcpReplayTranscript,
  makeAcpReplayCompletenessAssertion,
  makeAcpReplayRuntime,
} from "./AcpAdapter.testkit.ts";
import { KIRO_PROVIDER, makeKiroAdapter } from "@t3tools/provider-kiro/testing";

const KIRO_REPLAY_SETTINGS = Schema.decodeSync(KiroSettings)({ enabled: true });

function layerKiroProviderAdapterRegistryReplay(
  transcript: AcpReplayTranscript,
  options: { readonly replayGate?: ProviderReplayGate } = {},
) {
  const layerHost = TestProviderHost.layer().pipe(
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  return ProviderAdapterRegistry.layerFromAdaptersEffect(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const replayDir = yield* fileSystem
        .makeTempDirectoryScoped({
          prefix: `t3-orchestration-v2-kiro-replay-${transcript.scenario}-`,
        })
        .pipe(Effect.orDie);
      // 分叉时父子进程会并行关闭，不能共用回放游标或状态文件。
      const recordings: AcpReplayTranscript[] = [];
      let offset = 0;
      for (const [index, entry] of transcript.entries.entries()) {
        if (entry.type !== "runtime_exit" && index + 1 !== transcript.entries.length) continue;
        recordings.push({ ...transcript, entries: transcript.entries.slice(offset, index + 1) });
        offset = index + 1;
      }
      const statusPath = (index: number) => path.join(replayDir, `status-${index}.json`);
      let nextRuntime = 0;
      const scriptPath = yield* path
        .fromFileUrl(new URL("../../../scripts/acp-replay-agent.ts", import.meta.url))
        .pipe(Effect.orDie);
      const adapter = yield* makeKiroAdapter({
        instanceId: ProviderInstanceId.make("kiro"),
        settings: KIRO_REPLAY_SETTINGS,
        environment: {},
        selfInvocation: yield* resolveSelfInvocation(),
        makeRuntime: (runtimeInput) => {
          const index = nextRuntime++;
          const recording = recordings[index];
          if (!recording)
            return Effect.die(
              new Error(`Unexpected Kiro runtime ${index} for ${transcript.scenario}`),
            );
          return makeAcpReplayRuntime({
            transcript: recording,
            statusPath: statusPath(index),
            scriptPath,
            childProcessSpawner,
            fileSystem,
            ...(options.replayGate === undefined ? {} : { replayGate: options.replayGate }),
          })(runtimeInput);
        },
      });
      // 会话管理器记录关闭失败后继续退出；在所有会话释放后独立核对回放。
      yield* Effect.addFinalizer(() =>
        Effect.forEach(
          recordings,
          (recording, index) =>
            makeAcpReplayCompletenessAssertion(fileSystem, statusPath(index), recording),
          { discard: true },
        ).pipe(Effect.orDie),
      );
      return [adapter];
    }),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(layerHost, IdAllocator.layer).pipe(
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    // Held inbound lines must not outlive the scenario and wedge teardown.
    Layer.merge(
      Layer.effectDiscard(
        Effect.addFinalizer(() => Effect.sync(() => options.replayGate?.releaseAll())),
      ),
    ),
  );
}

export const KiroOrchestratorReplayHarness: OrchestratorV2ProviderReplayHarness<
  AcpReplayTranscript,
  AcpReplayTranscriptDecodeError
> = {
  driver: KIRO_PROVIDER,
  decodeTranscript: (transcript) => decodeAcpReplayTranscript(transcript, KIRO_PROVIDER),
  makeProviderAdapterRegistryLayer: layerKiroProviderAdapterRegistryReplay,
};
