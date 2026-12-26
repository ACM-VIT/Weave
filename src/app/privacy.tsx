import LegalScreen from '@/components/legal/LegalScreen';

export default function PrivacyScreen() {
  return (
    <LegalScreen
      title="Privacy Policy"
      updated="December 26, 2026"
      sections={[
        {
          heading: 'Information we process',
          paragraphs: [
            'Weave processes account identifiers, email address, profile details, connected GitHub information, repositories you view or save, reactions, comments, onboarding interests, device and session identifiers, and basic diagnostic information.',
          ],
        },
        {
          heading: 'How information is used',
          paragraphs: [
            'We use this information to authenticate users, provide social features, personalize repository recommendations, measure feed quality, prevent abuse, troubleshoot failures, and improve Weave.',
            'Interaction signals such as impressions, dwell time, likes, dislikes, saves, and README opens may be used to update recommendation profiles.',
          ],
        },
        {
          heading: 'Service providers',
          paragraphs: [
            'Weave relies on infrastructure and identity providers that may include GitHub, Google, Supabase, database and cache hosting, vector-search infrastructure, and application hosting. They process information only as needed to provide their services under their own terms.',
          ],
        },
        {
          heading: 'Storage and security',
          paragraphs: [
            'We use access controls, encrypted transport, short-lived access tokens, restricted service credentials, and other safeguards appropriate to the service. No internet service can guarantee absolute security.',
          ],
        },
        {
          heading: 'Retention and choices',
          paragraphs: [
            'You can request deletion here or in Account and safety. Confirming signs you out and hides your profile. Cleanup removes your Weave sign-in, uploaded photos, profile, Lists, activity, comments and recommendation profile.',
            'We keep a deletion record and an identifier to prevent old requests from restoring your account. Reports you made can remain without your account attached. Protected model and evaluation records require review before cleanup can finish. Cached copies may take time to expire.',
          ],
        },
        {
          heading: 'Updates and contact',
          paragraphs: [
            'Material policy changes will be reflected by an updated date and, when appropriate, an in-product notice. Privacy questions can be submitted through the support contact published with the Weave application or its official website.',
          ],
        },
      ]}
    />
  );
}
