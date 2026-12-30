import { ExamOrders } from '@/components/exam-orders';

export default async function ExamOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ appointmentId?: string }>;
}) {
  const resolved = await searchParams;
  return (
    <div className="mx-auto max-w-6xl">
      <ExamOrders appointmentId={resolved.appointmentId ?? ''} />
    </div>
  );
}
