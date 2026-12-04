import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { UrdfProvider } from "@/contexts/UrdfContext";
import { DragAndDropProvider } from "@/contexts/DragAndDropContext";
import { Toaster } from "@/components/ui/toaster";
import Landing from "@/pages/Landing";
import Teleoperation from "@/pages/Teleoperation";
import Calibration from "@/pages/Calibration";
import Recording from "@/pages/Recording";
import Training from "@/pages/Training";
import Inference from "@/pages/Inference";
import EditDataset from "@/pages/EditDataset";
import Upload from "@/pages/Upload";

import Data from "@/pages/Data";
import Models from "@/pages/Models";
import NotFound from "@/pages/NotFound";
import AppShell from "@/components/shell/AppShell";
import { RobotsProvider } from "@/hooks/useRobots";
import SingleTabGuard from "@/components/SingleTabGuard";
import TeleopStopNotice from "@/components/TeleopStopNotice";
import UpdateNotice from "@/components/UpdateNotice";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { ApiProvider } from "./contexts/ApiContext";
import { HfAuthProvider } from "./contexts/HfAuthContext";
import { OnboardingProvider } from "./contexts/OnboardingContext";

// Firebase only loads when someone opens the community.
const Community = lazy(() => import("@/pages/Community"));

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeProvider>
          <ApiProvider>
            <HfAuthProvider>
              <UrdfProvider>
                <DragAndDropProvider>
                  <BrowserRouter>
                    <SingleTabGuard>
                      <RobotsProvider>
                      <OnboardingProvider>
                        <TeleopStopNotice />
                        <UpdateNotice />
                        <Routes>
                          <Route element={<AppShell />}>
                            <Route path="/" element={<Landing />} />
                            <Route path="/teleoperation" element={<Teleoperation />} />
                            <Route path="/recording" element={<Recording />} />
                            <Route path="/upload" element={<Upload />} />
                            <Route path="/training" element={<Training />} />
                            <Route path="/training/:jobId" element={<Training />} />
                            <Route path="/inference" element={<Inference />} />
                            <Route path="/calibration" element={<Calibration />} />
                            <Route path="/edit-dataset" element={<EditDataset />} />
                            <Route path="/data" element={<Data />} />
                            <Route path="/models" element={<Models />} />
                            <Route
                              path="/community"
                              element={
                                <Suspense fallback={<div className="lab-page" />}>
                                  <Community />
                                </Suspense>
                              }
                            />
                            <Route path="*" element={<NotFound />} />
                          </Route>
                        </Routes>
                      </OnboardingProvider>
                      </RobotsProvider>
                    </SingleTabGuard>
                    <Toaster />
                  </BrowserRouter>
                </DragAndDropProvider>
              </UrdfProvider>
            </HfAuthProvider>
          </ApiProvider>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
