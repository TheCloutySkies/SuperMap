/**
 * Hosts the native SwiftUI Tools/Resources page on the iPhone wrapper.
 *
 * One list holds the tools and the link directory. A tool with its own site
 * opens in Safari; Media Forensics hands back to the app.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { TOOLS_LIST } from '../components/toolsList'
import { RESOURCE_SECTIONS } from '../components/ResourcesView'
import { isNativeApp } from '../lib/nativePlatform'

const GoodPhone = registerPlugin('GoodPhone')

function plainTools() {
  return TOOLS_LIST.map((tool) => ({
    id: tool.id,
    title: tool.title,
    desc: tool.desc || '',
    embedUrl: tool.embedUrl || '',
    apiDocsUrl: tool.apiDocsUrl || '',
    native: tool.native === 'forensics' ? 'forensics' : '',
  }))
}

function plainSections() {
  return RESOURCE_SECTIONS.map((section) => ({
    id: section.id,
    title: String(section.title || '').replace(/^[^A-Za-z0-9]+/, ''),
    items: (section.items || []).map((item) => ({
      name: item.name || '',
      url: item.url || '',
      desc: item.desc || '',
      embed: Boolean(item.embed),
    })),
  })).filter((section) => section.title && section.items.length)
}

export default function MobileToolsNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const handleAction = (action) => {
      if (!alive || !action) return
      if (action.type === 'close') {
        navigateRef.current(-1)
        return
      }
      if (action.type === 'forensics') {
        navigateRef.current('/forensics')
      }
    }

    GoodPhone.addListener('toolsAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    GoodPhone.presentTools({ tools: plainTools(), sections: plainSections() }).catch(() => {})

    return () => {
      alive = false
      if (listener) listener.remove()
      GoodPhone.dismissTools().catch(() => {})
    }
  }, [])

  return null
}
