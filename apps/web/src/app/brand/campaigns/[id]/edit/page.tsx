import { CampaignWizard } from '@/features/brand/wizard';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignWizard id={id} />;
}
