import { ClinicalRecordForm } from '@/components/clinical-record-form';

export default async function ClinicalRecordPage({
  params,
}: {
  params: Promise<{ appointmentId: string }>;
}) {
  const { appointmentId } = await params;
  return (
    <div className="mx-auto max-w-5xl">
      <ClinicalRecordForm appointmentId={appointmentId} />
    </div>
  );
}
