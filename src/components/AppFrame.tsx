import {
  Outlet,
  useNavigate,
  useParams,
  useRouter,
} from '@tanstack/react-router'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { SpaceRole } from '#/lib/access'
import type { TreeNode } from '#/lib/pages'
import type { SpaceSummary } from '#/lib/teams'
import { flushEditor } from '#/lib/editor-flush'
import { moveFailureToast } from '#/lib/page-lock-message'
import type { SearchHit } from '#/lib/search'
import {
  archivePageFn,
  createPageFn,
  movePageFn,
  renamePageFn,
} from '#/server/fns'
import { CreateTeamDialog } from './CreateTeamDialog'
import { DeletePageDialog } from './DeletePageDialog'
import { MoveDialog } from './MoveDialog'
import { SearchPanel } from './SearchPanel'
import { Sidebar } from './Sidebar'

export type SpaceOutlet = {
  createChild: (parentId: string, kind?: 'doc' | 'whiteboard') => void
  createRoot: (kind?: 'doc' | 'whiteboard') => void
  claimFresh: (pageId: string) => boolean
  releaseFresh: (pageId: string) => void
  requestDelete: (pageId: string) => void
  requestLock: (pageId: string, locked: boolean) => void
}

function findNode(nodes: TreeNode[], pageId: string): TreeNode | null {
  for (const node of nodes) {
    if (node.id === pageId) return node
    const nested = findNode(node.children, pageId)
    if (nested) return nested
  }
  return null
}

function containsId(nodes: TreeNode[], pageId: string): boolean {
  return nodes.some(
    (node) => node.id === pageId || containsId(node.children, pageId),
  )
}

function countDescendants(node: TreeNode): number {
  return node.children.reduce(
    (sum, child) => sum + 1 + countDescendants(child),
    0,
  )
}

function detach(
  nodes: TreeNode[],
  pageId: string,
): { tree: TreeNode[]; node: TreeNode | null } {
  let found: TreeNode | null = null
  const tree = nodes.flatMap((node) => {
    if (node.id === pageId) {
      found = node
      return []
    }
    const nested = detach(node.children, pageId)
    if (nested.node) found = nested.node
    return [{ ...node, children: nested.tree }]
  })
  return { tree, node: found }
}

function insertUnder(
  nodes: TreeNode[],
  parentId: string | null,
  node: TreeNode,
): TreeNode[] {
  const next = { ...node, parentId }
  if (!parentId) return [...nodes, next]
  return nodes.map((item) =>
    item.id === parentId
      ? { ...item, children: [...item.children, next] }
      : { ...item, children: insertUnder(item.children, parentId, node) },
  )
}

function relocate(nodes: TreeNode[], pageId: string, parentId: string | null) {
  const { tree, node } = detach(nodes, pageId)
  if (!node) return nodes
  return insertUnder(tree, parentId, node)
}

function treeStamp(nodes: TreeNode[]): string {
  return nodes
    .map(
      (node) =>
        `${node.id}:${node.parentId ?? ''}:${node.position}:${treeStamp(node.children)}`,
    )
    .join('|')
}

const SpaceOutletContext = createContext<SpaceOutlet | null>(null)

export function useSpaceOutlet(): SpaceOutlet {
  const value = useContext(SpaceOutletContext)
  if (!value) {
    throw new Error('useSpaceOutlet requires AppFrame')
  }
  return value
}

export function AppFrame({
  spaceId,
  spaceName,
  userName,
  tree,
  loading,
  error,
  spaces,
  role,
  pendingInvites,
  onRetry,
  localMode = false,
}: {
  spaceId: string
  spaceName: string
  userName: string
  tree: TreeNode[]
  loading?: boolean
  error?: string | null
  spaces: SpaceSummary[]
  role: SpaceRole
  pendingInvites: number
  onRetry?: () => void
  localMode?: boolean
}) {
  const [drawer, setDrawer] = useState(false)
  const [moving, setMoving] = useState<string | null>(null)
  const [placed, setPlaced] = useState<TreeNode[] | null>(null)
  const stamp = treeStamp(tree)
  const seenStamp = useRef(stamp)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const createTeamTrigger = useRef<HTMLElement | null>(null)
  const freshPageId = useRef<string | null>(null)
  const navigate = useNavigate()
  const router = useRouter()
  const params = useParams({ strict: false })

  useEffect(() => {
    if (seenStamp.current === stamp) return
    seenStamp.current = stamp
    setPlaced(null)
  }, [stamp])

  const shown = placed ?? tree

  useEffect(() => {
    if (!drawer) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

  useEffect(() => {
    const fresh = freshPageId.current
    if (fresh && params.pageId && params.pageId !== fresh) {
      freshPageId.current = null
    }
  }, [params.pageId])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setDrawer(false)
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openSearchHit = (hit: SearchHit, newTab: boolean) => {
    const location = router.buildLocation({
      to: '/s/$spaceId/p/$pageId',
      params: { spaceId: hit.spaceId, pageId: hit.id },
    })
    if (newTab) {
      window.open(location.href, '_blank', 'noopener')
      return
    }
    void flushEditor()
      .then(() =>
        navigate({
          to: '/s/$spaceId/p/$pageId',
          params: { spaceId: hit.spaceId, pageId: hit.id },
        }),
      )
      .catch(() => undefined)
  }

  const refresh = () => {
    void router.invalidate()
  }

  const create = async (
    parentId: string | null,
    kind: 'doc' | 'whiteboard' = 'doc',
  ) => {
    setCreateError(null)
    try {
      await flushEditor()
    } catch {
      setCreateError("Couldn't save. The new page was not created.")
      return
    }
    const created = await createPageFn({ data: { spaceId, parentId, kind } })
    setDrawer(false)
    // The tree loader is already on screen, so a normal invalidate refetches in
    // the background and this navigation drops that result. Wait for the space
    // tree before opening the page, including a page still titled Untitled.
    await router.invalidate({
      filter: (match) => match.routeId === '/_app/s/$spaceId',
      sync: true,
    })
    freshPageId.current = created.kind === 'doc' ? created.id : null
    await navigate({
      to: '/s/$spaceId/p/$pageId',
      params: { spaceId, pageId: created.id },
    })
  }

  const rename = async (pageId: string, title: string) => {
    await renamePageFn({ data: { pageId, title } })
    refresh()
  }

  const askDelete = (pageId: string) => {
    setDeleting(pageId)
  }

  const confirmDelete = async () => {
    if (!deleting) return
    const node = findNode(tree, deleting)
    const parentId = node?.parentId ?? null
    const viewing = params.pageId
    const affected =
      viewing === deleting ||
      (node != null && viewing != null && containsId(node.children, viewing))
    await archivePageFn({ data: { pageId: deleting } })
    const { tree: without } = detach(shown, deleting)
    flushSync(() => {
      setDeleting(null)
      setPlaced(without)
    })
    if (affected) {
      if (parentId) {
        await navigate({
          to: '/s/$spaceId/p/$pageId',
          params: { spaceId, pageId: parentId },
        })
      } else {
        await navigate({ to: '/s/$spaceId', params: { spaceId } })
      }
    }
    showToast('Page deleted.')
    refresh()
  }

  const showToast = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(null), 4000)
  }

  const setLock = async (pageId: string, locked: boolean) => {
    const response = await fetch(
      `/api/atlas/pages/${pageId}/${locked ? 'lock' : 'unlock'}`,
      { method: 'POST', credentials: 'same-origin' },
    )
    if (!response.ok) return
    showToast(locked ? 'Page locked.' : 'Page unlocked.')
    refresh()
  }

  const commitMove = async (pageId: string, parentId: string | null) => {
    flushSync(() => {
      setMoving(null)
      setPlaced(relocate(shown, pageId, parentId))
    })
    try {
      await movePageFn({ data: { pageId, parentId } })
      refresh()
    } catch (failure) {
      setPlaced(null)
      showToast(moveFailureToast(failure))
    }
  }

  const move = (parentId: string | null) => {
    if (!moving) return
    void commitMove(moving, parentId)
  }

  const blocked = Boolean(error)
  const guard =
    <TArgs extends unknown[]>(action: (...args: TArgs) => void) =>
    (...args: TArgs) => {
      if (blocked) return
      action(...args)
    }

  const spaceOutlet: SpaceOutlet = {
    createChild: (parentId, kind = 'doc') => {
      void create(parentId, kind)
    },
    createRoot: (kind = 'doc') => {
      void create(null, kind)
    },
    claimFresh: (pageId) => freshPageId.current === pageId,
    releaseFresh: (pageId) => {
      if (freshPageId.current === pageId) freshPageId.current = null
    },
    requestDelete: (pageId) => {
      if (blocked) return
      askDelete(pageId)
    },
    requestLock: (pageId, locked) => {
      if (blocked) return
      void setLock(pageId, locked)
    },
  }

  return (
    <>
      <div className="app" inert={creating ? true : undefined}>
        {drawer ? (
          <div className="scrim" onClick={() => setDrawer(false)} />
        ) : null}
        <Sidebar
          open={drawer}
          spaceId={spaceId}
          spaceName={spaceName}
          userName={userName}
          tree={shown}
          activeId={params.pageId}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onCreate={guard((parentId, kind) => {
            void create(parentId, kind ?? 'doc')
          })}
          onRename={guard((pageId, title) => {
            void rename(pageId, title)
          })}
          onMove={guard((pageId) => setMoving(pageId))}
          onDropMove={guard((pageId, parentId) => {
            void commitMove(pageId, parentId)
          })}
          onArchive={guard((pageId) => {
            askDelete(pageId)
          })}
          onLock={guard((pageId, locked) => {
            void setLock(pageId, locked)
          })}
          spaces={spaces}
          role={role}
          pendingInvites={pendingInvites}
          localMode={localMode}
          onOpenSearch={() => {
            setDrawer(false)
            setSearchOpen(true)
          }}
          onCreateTeam={() => {
            const active = document.activeElement
            const trigger =
              active instanceof HTMLElement
                ? (active
                    .closest('.switcher-wrap')
                    ?.querySelector<HTMLElement>('.sw') ?? active)
                : null
            createTeamTrigger.current = trigger
            setDrawer(false)
            setCreating(true)
          }}
          onNavigate={() => setDrawer(false)}
        />
        <div className="main" style={{ position: 'relative' }}>
          {createError ? (
            <div className="retry" role="alert">
              {createError}
            </div>
          ) : null}
          <button
            className="menu-btn"
            type="button"
            aria-label="Open pages"
            onClick={() => setDrawer(true)}
          >
            ☰
          </button>
          {error ? (
            <>
              <div className="top">
                <b>Pages</b>
              </div>
              <div className="nf space-error">
                <h1>Couldn't load this space.</h1>
                <p className="empty">Something went wrong.</p>
                {onRetry ? (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={onRetry}
                  >
                    Try again
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <SpaceOutletContext.Provider value={spaceOutlet}>
              <Outlet />
            </SpaceOutletContext.Provider>
          )}
        </div>
        {moving ? (
          <MoveDialog
            tree={shown}
            pageId={moving}
            onCancel={() => setMoving(null)}
            onMove={(parentId) => void move(parentId)}
          />
        ) : null}
        {deleting ? (
          <DeletePageDialog
            title={findNode(shown, deleting)?.title ?? 'Untitled'}
            childCount={(() => {
              const node = findNode(shown, deleting)
              return node ? countDescendants(node) : 0
            })()}
            onCancel={() => setDeleting(null)}
            onConfirm={confirmDelete}
          />
        ) : null}
        {toast ? (
          <div className="toast" role="status">
            {toast}
          </div>
        ) : null}
        {searchOpen ? (
          <SearchPanel
            onClose={() => setSearchOpen(false)}
            onOpen={openSearchHit}
          />
        ) : null}
      </div>
      {creating ? (
        <CreateTeamDialog
          onCancel={() => {
            setCreating(false)
            const trigger = createTeamTrigger.current
            createTeamTrigger.current = null
            trigger?.focus()
          }}
          onCreated={(nextSpaceId) => {
            setCreating(false)
            void router.invalidate().then(() =>
              navigate({
                to: '/s/$spaceId',
                params: { spaceId: nextSpaceId },
              }),
            )
          }}
        />
      ) : null}
    </>
  )
}
