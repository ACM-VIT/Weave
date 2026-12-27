import { useQuery } from '@tanstack/react-query';
import { getProfileCollections } from '../api/profile';
import { profileSectionQueries } from '../api/profile-section-queries';

export function useProfileSections(viewer: string | undefined) {
  const options = profileSectionQueries(viewer, {
    collections: signal => getProfileCollections(viewer!, signal),
  });
  return { collections: useQuery(options.collections) };
}
