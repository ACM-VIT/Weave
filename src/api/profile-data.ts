import type { RepositoryDetail } from '../models/repository';

export const PROFILE_REPOSITORY_PAGE_SIZE = 40;
export type ProfileRepositoryPage = {
  items: RepositoryDetail[];
  nextCursor?: string;
};

export function mergeProfileRepositoryPages(pages: ProfileRepositoryPage[]): RepositoryDetail[] {
  const byId = new Map<string, RepositoryDetail>();
  for (const page of pages) for (const item of page.items) byId.set(item.id, item);
  return [...byId.values()];
}
