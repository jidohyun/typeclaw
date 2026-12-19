import { loader } from 'fumadocs-core/source'
import { defineDocs } from 'fumadocs-mdx/macro'
import { icons } from 'lucide-react'
import { createElement } from 'react'

const collection = defineDocs({
  dir: 'content/docs',
  docs: {
    async: false,
    postprocess: {
      // Required for `page.data.getText('processed')`, used by the llms.txt routes.
      includeProcessedMarkdown: true,
    },
  },
})

export const source = loader({
  baseUrl: '/docs',
  source: collection.toFumadocsSource(),
  icon(icon) {
    if (icon && icon in icons) {
      return createElement(icons[icon as keyof typeof icons])
    }
  },
})
