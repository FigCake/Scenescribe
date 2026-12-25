import { InputSection, TrackSection } from './TranscribeInput';
import { CleanupSection } from './TranscribeCleanup';
import { HintSection, SourceReviewSection } from './TranscribeSource';
import { RunSection } from './TranscribeRun';
import { VoiceSection } from './VoiceSection';

export function TranscribePanel() {
  return (
    <>
      <InputSection />
      <TrackSection />
      <CleanupSection />
      <HintSection />
      <RunSection />
      <SourceReviewSection />
      <VoiceSection />
    </>
  );
}
