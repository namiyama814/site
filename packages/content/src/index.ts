import { z } from "zod";
import MarkdownIt from "markdown-it";
const text = z.string().max(200000);
const url = z
  .string()
  .max(2048)
  .refine(
    (v) => !v || /^https?:\/\//i.test(v) || /^mailto:[^\s]+$/i.test(v),
    "http(s) または mailto URLを指定してください",
  );
export const contentSchema = z.object({
  name: z.string().min(1).max(100),
  initials: z.string().max(10),
  description: z.string().max(1000),
  bio: z.array(text).max(100),
  skills: z.array(z.string().max(100)).max(100),
  projects: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        description: text,
        category: z.string().max(100),
        year: z.string().regex(/^\d{4}$/),
        url: url.optional(),
      }),
    )
    .max(500),
  activities: z
    .array(
      z.object({
        date: z
          .string()
          .regex(/^\d{4}\.\d{2}(\.\d{2})?$/)
          .refine(
            (v) =>
              +v.slice(5, 7) >= 1 &&
              +v.slice(5, 7) <= 12 &&
              (v.length === 7 || (+v.slice(8) >= 1 && +v.slice(8) <= 31)),
          ),
        title: z.string().min(1).max(200),
        type: z.string().max(100),
        details: text.optional(),
      }),
    )
    .max(2000),
  links: z
    .array(
      z.object({
        name: z.enum(["GitHub", "X", "Qiita", "Email"]),
        handle: z.string().max(200),
        url: url.optional(),
      }),
    )
    .max(4),
});
export type Portfolio = z.infer<typeof contentSchema>;
export type Activity = Portfolio["activities"][number];
const md = new MarkdownIt({ html: false, breaks: true, linkify: false });
const renderLink = md.renderer.rules.link_open ?? ((tokens, index, options, _env, renderer) => renderer.renderToken(tokens, index, options));
md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  if (/^https?:\/\//i.test(tokens[index].attrGet("href") ?? "")) {
    tokens[index].attrSet("target", "_blank");
    tokens[index].attrSet("rel", "noopener noreferrer");
  }
  return renderLink(tokens, index, options, env, renderer);
};
export const markdown = (source: string) => md.render(source);
