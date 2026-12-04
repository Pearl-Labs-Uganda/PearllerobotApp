import PageHeader from "@/components/shell/PageHeader";
import JobsSection from "@/components/jobs/JobsSection";

/** Training runs and the policies they produced: watch, run on the arm, import. */
const Models = () => (
  <div className="lab-page">
    <main className="mx-auto max-w-7xl px-4">
      <PageHeader
        title="Models"
        subtitle="Every training run and the policy it produced. Watch a run live, then press play on a checkpoint to let the arm try the task."
      />
      <JobsSection />
    </main>
  </div>
);

export default Models;
