import { ReviewPage } from '@/features/brand/reviews';
export default async function Page({ searchParams }: { searchParams: Promise<{ review?: string }> }) {
  const { review } = await searchParams;
  return <ReviewPage initialReview={review} />;
}
