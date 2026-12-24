import { performance } from 'node:perf_hooks'

// Time only the operation. Hardware-independent bounds belong in the benchmark.
export async function measure(name, operation, rounds = 7) {
  const samples = []
  let metrics
  for (let i = 0; i <= rounds; i++) {
    const start = performance.now()
    metrics = await operation()
    if (i) samples.push(performance.now() - start)
  }
  samples.sort((a,b) => a-b)
  console.log(JSON.stringify({ name, node: process.version, platform: process.platform, rounds,
    medianMs: +samples[Math.floor(rounds/2)].toFixed(3), ...metrics }))
}
