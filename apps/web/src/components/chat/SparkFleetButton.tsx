import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "~/components/ui/sidebar";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import {
  readLocalInferenceComposerEnabled,
  subscribeLocalInferenceComposer,
} from "../settings/localInference";

function SparkMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path
        fill="currentColor"
        d="M12 2.2 13.7 10.3 21.8 12 13.7 13.7 12 21.8 10.3 13.7 2.2 12 10.3 10.3Z"
      />
    </svg>
  );
}

/** Opens Local inference as a full settings page, from the sidebar footer. */
export function SparkFleetButton() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const enabled = useSyncExternalStore(
    subscribeLocalInferenceComposer,
    readLocalInferenceComposerEnabled,
    () => false,
  );
  if (!enabled) return null;
  const label = gt`Spark machines`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            size="icon"
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({ to: "/settings/local-inference" });
            }}
          >
            <SparkMark />
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}
