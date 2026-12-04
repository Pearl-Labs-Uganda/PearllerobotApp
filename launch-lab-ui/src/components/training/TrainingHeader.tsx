import React from "react";
import PageHeader from "@/components/shell/PageHeader";

const TrainingHeader: React.FC = () => (
  <PageHeader
    title="Train a policy"
    subtitle="Pick a dataset and a policy, then start. Training runs on this computer and shows up under Models while it runs."
  />
);

export default TrainingHeader;
