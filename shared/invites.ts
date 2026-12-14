/**
 * Group links are a team's shared links: its player link and its parent link (not the parent link for one child, not
 * personal links). While a team starts with Kabine they work at once; once the team is set up for a link's kind, a
 * join through the link waits for a coach's approval (docs/dev/security.md, trust model).
 *
 * Set up, in percent of the team's active players:
 * - player link: that many players have an access of their own;
 * - parent link: that many players have at least one linked parent with an access.
 */
export const GROUP_LINK_SET_UP_PERCENT = { player: 80, parent: 50 } as const;

export type GroupLinkKind = keyof typeof GROUP_LINK_SET_UP_PERCENT;

/** Is the team set up for this kind of group link? withAccess: players counted as above; players: active players. */
export function teamSetUp(kind: GroupLinkKind, withAccess: number, players: number): boolean {
  return players > 0 && withAccess * 100 >= players * GROUP_LINK_SET_UP_PERCENT[kind];
}

/** A team's state for its group links, as the invitations tab shows it ("18 of 20 players have an access"). */
export interface GroupLinkCounts {
  /** Active players of the team */
  players: number;
  /** Players with an access of their own (not waiting for approval) */
  player: number;
  /** Players with at least one linked parent who has an access (not waiting for approval) */
  parent: number;
}
