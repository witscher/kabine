// Administration → Teams and → Groups (src/pages/admin.tsx, src/pages/group.tsx).
import { t } from "@lingui/core/macro";
import { useLocation } from "preact-iso";
import { Segmented } from "./ui";

/** Teams and groups are two tabs of one page; each keeps its address. */
export function TeamGroupTabs({ active }: { active: "teams" | "groups" }) {
  const { route } = useLocation();
  return (
    <Segmented
      label={t`Teams and groups`}
      value={active}
      // Replaces the entry, so that "back" leads to the administration and not to the other tab
      onChange={(tab) => route(tab === "teams" ? "/verwaltung/mannschaften" : "/verwaltung/gruppen", true)}
      options={[
        { value: "teams", label: t`Teams` },
        { value: "groups", label: t`Groups` },
      ]}
    />
  );
}
