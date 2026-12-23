import type { NextConfig } from 'next'

const config: NextConfig = {
  // Large enough for a stock import of about 20,000 batches.
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
}
export default config
