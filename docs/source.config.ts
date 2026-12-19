import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins'
import { defineConfig } from 'fumadocs-mdx/config'

export default defineConfig({
  mdxOptions: {
    providerImportSource: '@/mdx-components',
    remarkPlugins: [remarkMdxMermaid],
  },
})
