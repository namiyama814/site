import type { Portfolio } from "@portfolio/content";

// Plain-text fields should not accidentally become Markdown markup.
const escape = (value: string) =>
  value.replace(/([\\`*_{}\[\]<>()#+\-.!|>])/g, "\\$1");

function activitiesMarkdown(activities: Portfolio["activities"]) {
  return [...activities]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((activity) => [
      `### ${escape(activity.title)}`,
      `${escape(activity.date)} · ${escape(activity.type)}`,
      activity.details,
    ].filter(Boolean).join("\n\n"))
    .join("\n\n");
}

export function portfolioMarkdown(portfolio: Portfolio, activityOnly = false) {
  if (activityOnly) {
    return `# ${escape(portfolio.name)} — Activity\n\n${activitiesMarkdown(portfolio.activities)}\n`;
  }

  return [
    `# ${escape(portfolio.name)}`,
    escape(portfolio.description),
    "## About",
    ...portfolio.bio.map(escape),
    portfolio.skills.map((skill) => `- ${escape(skill)}`).join("\n"),
    "## Works",
    ...portfolio.projects.map((project) => [
      `### ${escape(project.name)}`,
      `${escape(project.year)} · ${escape(project.category)}`,
      escape(project.description),
      project.url ? `<${project.url}>` : undefined,
    ].filter(Boolean).join("\n\n")),
    "## Activity",
    activitiesMarkdown(portfolio.activities),
    "## Links",
    portfolio.links.map((link) =>
      `- ${escape(link.name)}${link.handle ? `: ${escape(link.handle)}` : ""}${link.url ? ` <${link.url}>` : ""}`,
    ).join("\n"),
  ].filter(Boolean).join("\n\n") + "\n";
}

export function markdownResponse(portfolio: Portfolio, activityOnly = false) {
  return new Response(portfolioMarkdown(portfolio, activityOnly), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
