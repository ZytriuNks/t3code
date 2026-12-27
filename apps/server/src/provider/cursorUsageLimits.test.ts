import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  cursorUsageResponseToLimits,
  readCursorUsageLimits,
} from "../../../../packages/provider-cursor/src/server/usageLimits.ts";

describe("Cursor usage limits", () => {
  const checkedAt = "2026-09-16T00:00:00.000Z";

  it("uses the advertised percentages and billing-cycle reset", () => {
    const limits = cursorUsageResponseToLimits(
      {
        billingCycleEnd: "1789876386000",
        planUsage: { totalPercentUsed: 72.4, autoPercentUsed: 69.5, apiPercentUsed: 100 },
      },
      checkedAt,
    );
    expect(limits.windows).toEqual(
      expect.arrayContaining([
        {
          id: "totalPercentUsed",
          kind: "monthly",
          label: "Overall",
          usedPercent: 72.4,
          resetsAt: "2026-09-20T03:53:06.000Z",
        },
        {
          id: "autoPercentUsed",
          kind: "monthly",
          label: "Cursor Models",
          usedPercent: 69.5,
          resetsAt: "2026-09-20T03:53:06.000Z",
        },
        {
          id: "apiPercentUsed",
          kind: "monthly",
          label: "Other Models",
          usedPercent: 100,
          resetsAt: "2026-09-20T03:53:06.000Z",
        },
      ]),
    );
  });

  it("does not invent unused allowance for absent buckets", () => {
    expect(cursorUsageResponseToLimits({ planUsage: {} }, checkedAt).unavailable?.reason).toBe(
      "unsupported",
    );
    expect(
      cursorUsageResponseToLimits({ planUsage: { totalPercentUsed: 0 } }, checkedAt).windows,
    ).toEqual([{ id: "totalPercentUsed", kind: "monthly", label: "Overall", usedPercent: 0 }]);
    expect(
      cursorUsageResponseToLimits({ planUsage: { totalPercentUsed: 150 } }, checkedAt).windows,
    ).toEqual([{ id: "totalPercentUsed", kind: "monthly", label: "Overall", usedPercent: 100 }]);
  });

  it.effect("uses the configured fallback when the instance has no API endpoint", () =>
    Effect.gen(function* () {
      for (const apiEndpoint of [undefined, "https://cursor.example/"]) {
        const limits = yield* readCursorUsageLimits(
          {},
          {
            CURSOR_AUTH_TOKEN: "fixture-token",
            ...(apiEndpoint ? { CURSOR_API_ENDPOINT: apiEndpoint } : {}),
          },
        ).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              expect(request.url).toBe(
                `${apiEndpoint?.replace(/\/$/, "") ?? "https://api2.cursor.sh"}/aiserver.v1.DashboardService/GetCurrentPeriodUsage`,
              );
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({ planUsage: { totalPercentUsed: 25 } }),
                ),
              );
            }),
          ),
        );
        expect(limits.windows[0]?.usedPercent).toBe(25);
      }
    }),
  );

  it.effect("uses the supplied credentials and endpoint even when usage enabled is false", () =>
    Effect.gen(function* () {
      const client = HttpClient.make((request) => {
        expect(request.url).toBe(
          "https://cursor.example/aiserver.v1.DashboardService/GetCurrentPeriodUsage",
        );
        expect(request.method).toBe("POST");
        expect(request.headers.authorization).toBe("Bearer instance-token");
        expect(request.headers["connect-protocol-version"]).toBe("1");
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ enabled: false, planUsage: { totalPercentUsed: 42 } }),
          ),
        );
      });
      const limits = yield* readCursorUsageLimits(
        { apiEndpoint: "https://cursor.example/" },
        { CURSOR_AUTH_TOKEN: "instance-token", CURSOR_API_ENDPOINT: "https://fallback.example" },
      ).pipe(Effect.provideService(HttpClient.HttpClient, client));
      expect(limits.windows[0]?.usedPercent).toBe(42);
    }),
  );

  it.effect("requires explicit credentials regardless of the CLI credential store", () =>
    Effect.gen(function* () {
      for (const credentialStore of ["memory", "default", "file"]) {
        for (const token of [undefined, "explicit-token"]) {
          const limits = yield* readCursorUsageLimits(
            { apiEndpoint: "" },
            {
              AGENT_CLI_CREDENTIAL_STORE: credentialStore,
              ...(token ? { CURSOR_AUTH_TOKEN: token } : {}),
            },
          ).pipe(
            Effect.provideService(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                expect(token).toBe("explicit-token");
                expect(request.headers.authorization).toBe("Bearer explicit-token");
                return Effect.succeed(
                  HttpClientResponse.fromWeb(
                    request,
                    Response.json({ planUsage: { totalPercentUsed: 10 } }),
                  ),
                );
              }),
            ),
          );
          if (token) expect(limits.windows[0]?.usedPercent).toBe(10);
          else expect(limits.unavailable?.reason).toBe("unsupported");
        }
      }
    }),
  );

  it.effect("reports failed requests without exposing credentials or response bodies", () =>
    Effect.gen(function* () {
      const limits = yield* readCursorUsageLimits(
        { apiEndpoint: "" },
        { CURSOR_AUTH_TOKEN: "private-token" },
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response("private response", { status: 401 }),
              ),
            ),
          ),
        ),
      );
      expect(limits.unavailable).toEqual({
        reason: "probeFailed",
        message: "Grok Build could not read usage limits.",
      });
    }),
  );

  it.effect("does not send an API key to a custom endpoint", () =>
    Effect.gen(function* () {
      const limits = yield* readCursorUsageLimits(
        { apiEndpoint: "https://cursor.example" },
        { CURSOR_API_KEY: "different-account" },
      ).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("must not request usage")),
        ),
      );
      expect(limits.unavailable?.reason).toBe("unsupported");
    }),
  );
});
