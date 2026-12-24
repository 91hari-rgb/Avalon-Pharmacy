import type { NextConfig } from 'next'

const config: NextConfig = {
  // It zips on another thread, which only works when it is loaded as it is.
  serverExternalPackages: ['fflate'],
  // Large enough for a stock import of about 20,000 batches.
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
}
export default config
