export function normalizeSupporterMembers(rawMembers) {
  if (!Array.isArray(rawMembers)) return [];

  return rawMembers
    .map((member, index) => {
      const name = String(member?.displayName || "").trim();
      const membershipLevel = String(member?.membershipLevel || "").trim();
      if (!name || !["SUPPORTER", "SUPPORTER_PLUS"].includes(membershipLevel)) return null;

      const supporterSince = String(member?.supporterSince || "").trim() || null;
      const avatarUrl = String(member?.avatarUrl || "").trim() || null;
      return {
        id: `${name}|${supporterSince || ""}#${index}`,
        name,
        avatarUrl,
        membershipLevel,
        supporterSince
      };
    })
    .filter(Boolean);
}

// Android GitHubContributorsRepository: the server's order, one card per account.
export function normalizeContributors(rawContributors) {
  if (!Array.isArray(rawContributors)) return [];

  const seenIds = new Set();
  return rawContributors
    .map((contributor) => {
      const login = String(contributor?.login || "").trim();
      const id = String(contributor?.id || "").trim() || login;
      if (!login || !(Number(contributor?.contributions) > 0) || seenIds.has(id)) return null;
      seenIds.add(id);
      return {
        id,
        name: login,
        githubLogin: login,
        avatarUrl: String(contributor?.avatarUrl || "").trim() || null,
        profileUrl: String(contributor?.profileUrl || "").trim() || null
      };
    })
    .filter(Boolean);
}

export function parseSponsorNames(rawNames) {
  return String(rawNames || "")
    .split(",")
    .map((rawName, index) => {
      const name = rawName.trim();
      if (!name) return null;

      return {
        id: `${name.toLowerCase()}|${index}`,
        name,
        channelUrl: null,
        createdAt: "",
        sortTimestamp: 2147483647 - index
      };
    })
    .filter(Boolean);
}
