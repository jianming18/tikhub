export async function simulateVideoUpload(
  progress: (value: number) => void,
  signal: AbortSignal,
  fail: boolean,
  control: { wait: (signal: AbortSignal) => Promise<void> },
) {
  for (let percent = 10; percent <= 100; percent += 10) {
    await new Promise<void>((resolve) => setTimeout(resolve, 120));
    await control.wait(signal);
    if (fail && percent === 50) throw new Error("Simulated transfer failure");
    progress(percent);
  }
}
