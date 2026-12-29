import type { DevicePlatformAvailability } from "@t3tools/contracts/device";
import { useGT } from "gt-react";
import { Check, Minus } from "lucide-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function DeviceHostAvailability({
  platforms,
}: {
  platforms: ReadonlyArray<DevicePlatformAvailability>;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {platforms.map(({ platform, available, reason }) => {
        const name = platform === "ios" ? "iOS" : "Android";
        const status = available
          ? gt`${{ platform: name }} available`
          : gt`${{ platform: name }} unavailable`;
        return (
          <SharedTooltipTrigger
            key={platform}
            render={<span tabIndex={0} className="inline-flex items-center gap-1" />}
            label={reason ?? status}
          >
            {available ? <Check className="size-3" /> : <Minus className="size-3" />}
            {status}
          </SharedTooltipTrigger>
        );
      })}
    </div>
  );
}
