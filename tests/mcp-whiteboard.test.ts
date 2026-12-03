import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApiToken } from '../src/lib/api-tokens'
import { getDb } from '../src/lib/db'
import {
  BOARD_CONFLICT,
  DRAWING_MAX_BYTES,
  WHITEBOARD_PLACEHOLDER,
  canonicalElements,
} from '../src/lib/drawing'
import type { DrawingFiles } from '../src/lib/drawing'
import { handleDrawingRequest } from '../src/lib/drawing-request'
import { handleMcp } from '../src/lib/mcp'
import {
  archivePage,
  createPage,
  getPageView,
  setPageLock,
} from '../src/lib/pages'
import { page } from '../src/lib/schema'
import { searchVisiblePages } from '../src/lib/search'
import {
  acceptInvite,
  createInvite,
  createTeam,
  removeMember,
} from '../src/lib/teams'
import { createUser } from './helpers'

const PNG_DATA =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function sampleFiles(id = 'file-png-1', dataURL = PNG_DATA): DrawingFiles {
  return {
    [id]: {
      id,
      mimeType: 'image/png',
      dataURL,
      created: 1_700_000_000_000,
    },
  }
}

function mcp(token: string, body: unknown, accept = 'application/json') {
  return handleMcp(
    new Request('http://127.0.0.1:3000/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept,
      },
      body: JSON.stringify(body),
    }),
  )
}

function call(
  token: string,
  name: string,
  args: Record<string, unknown>,
  accept = 'application/json',
) {
  return mcp(
    token,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    accept,
  )
}

type WhiteboardResult = {
  id?: string
  space_id?: string
  parent_id?: string | null
  drawing_id?: string
  title?: string
  version?: number
  elements?: unknown[]
  app_state?: Record<string, unknown>
  files?: DrawingFiles
  updated_at?: string
}

async function parseTool<T = Record<string, unknown>>(response: Response) {
  const payload = (await response.json()) as {
    result?: { content?: Array<{ text?: string }> }
    error?: { code?: number; message?: string }
  }
  const text = payload.result?.content?.[0]?.text
  return {
    status: response.status,
    error: payload.error,
    data: (text ? JSON.parse(text) : {}) as T,
  }
}

function postDrawing(token: string, body: object) {
  return handleDrawingRequest(
    new Request('http://127.0.0.1/api/drawings', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
  )
}

describe('MCP whiteboard capabilities', () => {
  it('advertises get_whiteboard and update_whiteboard schemas in tools/list', async () => {
    const owner = await createUser('Schema Owner')
    const token = await createApiToken(owner.user.id, { name: 'schema' })
    const res = await mcp(token.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      result: {
        tools: Array<{
          name: string
          inputSchema: {
            properties?: Record<string, unknown>
            required?: string[]
            additionalProperties?: boolean
          }
        }>
      }
    }
    const getTool = body.result.tools.find((t) => t.name === 'get_whiteboard')
    const updateTool = body.result.tools.find(
      (t) => t.name === 'update_whiteboard',
    )
    expect(getTool?.inputSchema.required).toEqual(['page_id'])
    expect(getTool?.inputSchema.additionalProperties).toBe(false)
    expect(updateTool?.inputSchema.required).toEqual(['page_id', 'version'])
    expect(updateTool?.inputSchema.additionalProperties).toBe(false)
    expect(Object.keys(updateTool?.inputSchema.properties ?? {})).toEqual([
      'page_id',
      'version',
      'title',
      'elements',
      'app_state',
      'files',
    ])
  })

  it('gets and updates a whiteboard scene, title, search index, and attribution', async () => {
    const owner = await createUser('Board MCP Owner')
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'System Design',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'writer',
      scope: 'read_write',
    })

    // get_page exposes kind: 'whiteboard' while preserving WHITEBOARD_PLACEHOLDER
    const pageRead = await parseTool<{ kind?: string; body?: string }>(
      await call(writer.token, 'get_page', { page_id: board.id }),
    )
    expect(pageRead.status).toBe(200)
    expect(pageRead.data.kind).toBe('whiteboard')
    expect(pageRead.data.body).toBe(WHITEBOARD_PLACEHOLDER)

    // Initial get_whiteboard
    const initial = await parseTool<WhiteboardResult>(
      await call(writer.token, 'get_whiteboard', { page_id: board.id }),
    )
    expect(initial.status).toBe(200)
    expect(initial.data).toMatchObject({
      id: board.id,
      space_id: owner.space.id,
      parent_id: null,
      drawing_id: board.drawing?.id,
      title: 'System Design',
      version: 1,
      elements: [],
      app_state: {},
      files: {},
    })
    expect(initial.data.updated_at).toEqual(expect.any(String))

    // Full update via MCP
    const secretId = 'rect-secret-id'
    const labelText = 'gateway-service-label'
    const nextElements = [
      {
        id: secretId,
        type: 'rectangle',
        text: secretId,
        x: 10,
        y: 20,
        width: 140,
        height: 60,
      },
      { id: 'txt-1', type: 'text', text: labelText, x: 24, y: 36 },
      {
        id: 'arr-1',
        type: 'arrow',
        x: 150,
        y: 50,
        points: [
          [0, 0],
          [80, 0],
        ],
      },
    ]
    const updated = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 1,
        title: 'Architecture Map',
        elements: nextElements,
        app_state: { viewBackgroundColor: 'white', gridSize: 20 },
        files: {},
      }),
    )
    expect(updated.status).toBe(200)
    expect(updated.data.version).toBe(2)
    expect(updated.data.title).toBe('Architecture Map')
    expect(canonicalElements(updated.data.elements ?? [])).toBe(
      canonicalElements(nextElements),
    )
    expect(updated.data.app_state).toEqual({
      viewBackgroundColor: 'white',
      gridSize: 20,
    })

    // Persisted in DB with token attribution and searchable label text only
    const pageRow = await getDb()
      .select()
      .from(page)
      .where(eq(page.id, board.id))
      .limit(1)
    expect(pageRow[0]?.updatedViaTokenId).toBe(writer.id)
    expect(pageRow[0]?.bodyText).toBe(labelText)

    const labelSearch = await parseTool<{
      hits?: Array<{ id?: string; kind?: string }>
    }>(await call(writer.token, 'search_pages', { query: labelText }))
    expect(labelSearch.status).toBe(200)
    expect(labelSearch.data.hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: board.id, kind: 'whiteboard' }),
      ]),
    )
    const secretSearch = await searchVisiblePages(owner.user.id, secretId)
    expect(secretSearch.some((hit) => hit.id === board.id)).toBe(false)

    // Subsequent get_whiteboard reflects saved scene
    const reloaded = await parseTool<WhiteboardResult>(
      await call(writer.token, 'get_whiteboard', { page_id: board.id }),
    )
    expect(reloaded.status).toBe(200)
    expect(reloaded.data.version).toBe(2)
    expect(reloaded.data.title).toBe('Architecture Map')
    expect(canonicalElements(reloaded.data.elements ?? [])).toBe(
      canonicalElements(nextElements),
    )
    expect(reloaded.data.app_state).toEqual({
      viewBackgroundColor: 'white',
      gridSize: 20,
    })
  })

  it('supports partial updates and preserves lastEdited when scene and title are unchanged', async () => {
    const owner = await createUser('Partial Board Owner')
    const other = await createUser('Prior Editor')
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Partial Board',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'partial',
      scope: 'read_write',
    })

    const imgEl = {
      id: 'img-1',
      type: 'image',
      fileId: 'file-png-1',
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      status: 'saved',
    }
    const textEl = { id: 't-1', type: 'text', text: 'v1-label', x: 10, y: 10 }
    const seed = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 1,
        elements: [imgEl, textEl],
        app_state: { gridSize: 16 },
        files: {
          ...sampleFiles('file-png-1'),
          ...sampleFiles('unused-file'),
        },
      }),
    )
    expect(seed.status).toBe(200)
    expect(seed.data.version).toBe(2)
    // Unreferenced file pruned
    expect(Object.keys(seed.data.files ?? {})).toEqual(['file-png-1'])

    // Elements-only update preserves title, app_state, and active files
    const textEl2 = { id: 't-1', type: 'text', text: 'v2-label', x: 10, y: 10 }
    const elementsOnly = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 2,
        elements: [imgEl, textEl2],
      }),
    )
    expect(elementsOnly.status).toBe(200)
    expect(elementsOnly.data.version).toBe(3)
    expect(elementsOnly.data.title).toBe('Partial Board')
    expect(elementsOnly.data.app_state).toEqual({ gridSize: 16 })
    expect(elementsOnly.data.files?.['file-png-1']?.dataURL).toBe(PNG_DATA)

    // Title-only update preserves elements, app_state, and files
    const titleOnly = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 3,
        title: '   Renamed Board   ',
      }),
    )
    expect(titleOnly.status).toBe(200)
    expect(titleOnly.data.version).toBe(4)
    expect(titleOnly.data.title).toBe('Renamed Board')
    expect(titleOnly.data.app_state).toEqual({ gridSize: 16 })
    expect(titleOnly.data.files?.['file-png-1']?.dataURL).toBe(PNG_DATA)
    expect(canonicalElements(titleOnly.data.elements ?? [])).toBe(
      canonicalElements([imgEl, textEl2]),
    )

    // Removing the image element without passing files prunes the orphaned file
    const pruned = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 4,
        elements: [textEl2],
      }),
    )
    expect(pruned.status).toBe(200)
    expect(pruned.data.version).toBe(5)
    expect(pruned.data.files).toEqual({})

    // App-state-only update does not bump lastEditedBy/lastEditedAt
    await getDb()
      .update(page)
      .set({
        lastEditedBy: other.user.id,
        lastEditedAt: new Date('2024-01-01T00:00:00.000Z'),
      })
      .where(eq(page.id, board.id))

    const stateOnly = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 5,
        app_state: { gridSize: 32 },
      }),
    )
    expect(stateOnly.status).toBe(200)
    expect(stateOnly.data.version).toBe(6)
    expect(stateOnly.data.app_state).toEqual({ gridSize: 32 })
    const afterState = await getDb()
      .select()
      .from(page)
      .where(eq(page.id, board.id))
      .limit(1)
    expect(afterState[0]?.lastEditedBy).toBe(other.user.id)
    expect(afterState[0]?.lastEditedAt?.toISOString()).toBe(
      '2024-01-01T00:00:00.000Z',
    )

    // Repeating the same elements also leaves lastEditedBy/lastEditedAt untouched
    const repeated = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 6,
        elements: [textEl2],
      }),
    )
    expect(repeated.status).toBe(200)
    expect(repeated.data.version).toBe(7)
    const afterRepeat = await getDb()
      .select()
      .from(page)
      .where(eq(page.id, board.id))
      .limit(1)
    expect(afterRepeat[0]?.lastEditedBy).toBe(other.user.id)
    expect(afterRepeat[0]?.lastEditedAt?.toISOString()).toBe(
      '2024-01-01T00:00:00.000Z',
    )
  })

  it('enforces optimistic version conflicts across MCP and /api/drawings', async () => {
    const owner = await createUser('Conflict Owner')
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Shared Canvas',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'conflict',
      scope: 'read_write',
    })

    // Browser/API saves version 1 -> 2
    const apiSave = await postDrawing(writer.token, {
      pageId: board.id,
      version: 1,
      elements: [
        { id: 'human-1', type: 'text', text: 'from human', x: 1, y: 1 },
      ],
      appState: {},
      files: {},
    })
    expect(apiSave.status).toBe(200)

    // Stale MCP update with version 1 fails with 409 and -32009
    const staleMcp = await parseTool(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 1,
        elements: [
          { id: 'agent-1', type: 'text', text: 'clobber', x: 2, y: 2 },
        ],
      }),
    )
    expect(staleMcp.status).toBe(409)
    expect(staleMcp.error).toEqual({ code: -32009, message: BOARD_CONFLICT })
    const kept = await getPageView(owner.user.id, board.id)
    expect(kept.drawing?.version).toBe(2)
    expect(JSON.stringify(kept.drawing?.elements)).toContain('from human')

    // Fresh MCP update with version 2 -> 3 succeeds
    const freshMcp = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 2,
        elements: [
          { id: 'agent-2', type: 'text', text: 'from agent', x: 2, y: 2 },
        ],
      }),
    )
    expect(freshMcp.status).toBe(200)
    expect(freshMcp.data.version).toBe(3)

    // Stale /api/drawings POST with version 2 fails with 409
    const staleApi = await postDrawing(writer.token, {
      pageId: board.id,
      version: 2,
      elements: [
        { id: 'human-2', type: 'text', text: 'late human', x: 3, y: 3 },
      ],
      appState: {},
      files: {},
    })
    expect(staleApi.status).toBe(409)
    expect(await staleApi.text()).toContain(BOARD_CONFLICT)
  })

  it('enforces read token scope, access control, team removal, archival, and page locks', async () => {
    const owner = await createUser('Access Owner')
    const member = await createUser('Access Member')
    const outsider = await createUser('Access Outsider')
    const team = await createTeam(owner.user.id, 'Board Team')
    const invite = await createInvite(owner.user.id, team.id, member.user.id)
    await acceptInvite(member.user.id, invite.id)

    const personalBoard = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Personal Board',
      kind: 'whiteboard',
    })
    const teamBoard = await createPage(owner.user.id, {
      spaceId: team.spaceId,
      title: 'Team Board',
      kind: 'whiteboard',
    })
    const parentPage = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Parent Doc',
    })
    const childBoard = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      parentId: parentPage.id,
      title: 'Nested Board',
      kind: 'whiteboard',
    })

    const ownerRead = await createApiToken(owner.user.id, {
      name: 'owner-read',
      scope: 'read',
    })
    const ownerWrite = await createApiToken(owner.user.id, {
      name: 'owner-write',
      scope: 'read_write',
    })
    const memberWrite = await createApiToken(member.user.id, {
      name: 'member-write',
      scope: 'read_write',
    })
    const outsiderWrite = await createApiToken(outsider.user.id, {
      name: 'outsider-write',
      scope: 'read_write',
    })

    // Read-only token can get_whiteboard, cannot update_whiteboard
    const roGet = await parseTool<WhiteboardResult>(
      await call(ownerRead.token, 'get_whiteboard', {
        page_id: personalBoard.id,
      }),
    )
    expect(roGet.status).toBe(200)
    expect(roGet.data.id).toBe(personalBoard.id)

    const roUpdate = await parseTool(
      await call(ownerRead.token, 'update_whiteboard', {
        page_id: personalBoard.id,
        version: 1,
        title: 'Denied',
      }),
    )
    expect(roUpdate.status).toBe(403)
    expect(roUpdate.error).toEqual({ code: -32003, message: 'Forbidden' })
    expect((await getPageView(owner.user.id, personalBoard.id)).title).toBe(
      'Personal Board',
    )

    // Outsider gets identical 404 to missing page_id on both get and update
    const missingGet = await call(ownerWrite.token, 'get_whiteboard', {
      page_id: 'does-not-exist',
    })
    const outsiderGet = await call(outsiderWrite.token, 'get_whiteboard', {
      page_id: personalBoard.id,
    })
    expect(missingGet.status).toBe(404)
    expect(outsiderGet.status).toBe(404)
    expect(await outsiderGet.text()).toBe(await missingGet.text())

    const missingUpdate = await call(ownerWrite.token, 'update_whiteboard', {
      page_id: 'does-not-exist',
      version: 1,
      title: 'Nope',
    })
    const outsiderUpdate = await call(
      outsiderWrite.token,
      'update_whiteboard',
      {
        page_id: personalBoard.id,
        version: 1,
        title: 'Nope',
      },
    )
    expect(missingUpdate.status).toBe(404)
    expect(outsiderUpdate.status).toBe(404)
    expect(await outsiderUpdate.text()).toBe(await missingUpdate.text())

    // Team member can read & write unlocked team whiteboard
    const memberEdit = await parseTool<WhiteboardResult>(
      await call(memberWrite.token, 'update_whiteboard', {
        page_id: teamBoard.id,
        version: 1,
        elements: [{ id: 'm1', type: 'rectangle', x: 5, y: 5 }],
      }),
    )
    expect(memberEdit.status).toBe(200)
    expect(memberEdit.data.version).toBe(2)

    // Locked team whiteboard blocks member update with 423, allows member read and owner update
    await setPageLock(owner.user.id, teamBoard.id, true)
    const memberReadLocked = await parseTool<WhiteboardResult>(
      await call(memberWrite.token, 'get_whiteboard', {
        page_id: teamBoard.id,
      }),
    )
    expect(memberReadLocked.status).toBe(200)
    expect(memberReadLocked.data.version).toBe(2)

    const memberWriteLocked = await parseTool(
      await call(memberWrite.token, 'update_whiteboard', {
        page_id: teamBoard.id,
        version: 2,
        title: 'Blocked',
      }),
    )
    expect(memberWriteLocked.status).toBe(423)
    expect(memberWriteLocked.error?.message).toBe(
      'Page is locked by Access Owner',
    )
    expect(
      (await getPageView(owner.user.id, teamBoard.id)).drawing?.version,
    ).toBe(2)

    const ownerWriteLocked = await parseTool<WhiteboardResult>(
      await call(ownerWrite.token, 'update_whiteboard', {
        page_id: teamBoard.id,
        version: 2,
        title: 'Owner Edit',
      }),
    )
    expect(ownerWriteLocked.status).toBe(200)
    expect(ownerWriteLocked.data.version).toBe(3)

    // Removing member revokes access immediately (404)
    await removeMember(owner.user.id, team.id, member.user.id)
    expect(
      (
        await call(memberWrite.token, 'get_whiteboard', {
          page_id: teamBoard.id,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call(memberWrite.token, 'update_whiteboard', {
          page_id: teamBoard.id,
          version: 3,
          title: 'Former member',
        })
      ).status,
    ).toBe(404)

    // Archiving a whiteboard or its ancestor hides it from both tools (404)
    await archivePage(owner.user.id, personalBoard.id)
    expect(
      (
        await call(ownerWrite.token, 'get_whiteboard', {
          page_id: personalBoard.id,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call(ownerWrite.token, 'update_whiteboard', {
          page_id: personalBoard.id,
          version: 1,
          title: 'Archived',
        })
      ).status,
    ).toBe(404)

    await archivePage(owner.user.id, parentPage.id)
    expect(
      (
        await call(ownerWrite.token, 'get_whiteboard', {
          page_id: childBoard.id,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await call(ownerWrite.token, 'update_whiteboard', {
          page_id: childBoard.id,
          version: 1,
          title: 'Archived child',
        })
      ).status,
    ).toBe(404)
  })

  it('rejects doc pages, malformed payloads, unsafe files, unknown arguments, and oversize scenes', async () => {
    const owner = await createUser('Validate Owner')
    const outsider = await createUser('Validate Outsider')
    const doc = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Regular Doc',
    })
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Strict Board',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'validate',
      scope: 'read_write',
    })
    const outsiderToken = await createApiToken(outsider.user.id, {
      name: 'outsider',
      scope: 'read_write',
    })

    // Accessible doc returns 400; inaccessible doc returns 404 (never reveals existence)
    const docGet = await parseTool(
      await call(writer.token, 'get_whiteboard', { page_id: doc.id }),
    )
    expect(docGet.status).toBe(400)
    expect(docGet.error?.message).toBe('Page is not a whiteboard')

    const docUpdate = await parseTool(
      await call(writer.token, 'update_whiteboard', {
        page_id: doc.id,
        version: 1,
        title: 'Nope',
      }),
    )
    expect(docUpdate.status).toBe(400)
    expect(docUpdate.error?.message).toBe('Page is not a whiteboard')

    expect(
      (await call(outsiderToken.token, 'get_whiteboard', { page_id: doc.id }))
        .status,
    ).toBe(404)
    expect(
      (
        await call(outsiderToken.token, 'update_whiteboard', {
          page_id: doc.id,
          version: 1,
          title: 'Nope',
        })
      ).status,
    ).toBe(404)

    // Bad inputs all return 400 and leave board at version 1
    const badCalls: Array<Record<string, unknown>> = [
      { page_id: '', version: 1, title: 'x' },
      { page_id: board.id, title: 'missing version' },
      { page_id: board.id, version: -1, title: 'neg' },
      { page_id: board.id, version: 1.5, title: 'float' },
      { page_id: board.id, version: '1', title: 'str' },
      { page_id: board.id, version: 1 }, // no updatable field
      { page_id: board.id, version: 1, parent_id: null, title: 'move' },
      { page_id: board.id, version: 1, appState: { gridSize: 10 } },
      { page_id: board.id, version: 1, title: 123 },
      { page_id: board.id, version: 1, title: 'a'.repeat(201) },
      { page_id: board.id, version: 1, elements: 'not-array' },
      { page_id: board.id, version: 1, elements: [null] },
      { page_id: board.id, version: 1, elements: ['bad'] },
      { page_id: board.id, version: 1, elements: [{}] },
      { page_id: board.id, version: 1, elements: [{ type: '   ' }] },
      {
        page_id: board.id,
        version: 1,
        elements: [{ type: 'rectangle', id: 42 }],
      },
      { page_id: board.id, version: 1, app_state: null },
      { page_id: board.id, version: 1, app_state: [] },
      { page_id: board.id, version: 1, files: null },
      { page_id: board.id, version: 1, files: [] },
      {
        page_id: board.id,
        version: 1,
        elements: [{ id: 'img-1', type: 'image', fileId: 'missing' }],
        files: {},
      },
      {
        page_id: board.id,
        version: 1,
        elements: [{ id: 'img-1', type: 'image', fileId: 'missing' }],
      },
      {
        page_id: board.id,
        version: 1,
        files: {
          bad: {
            id: 'bad',
            mimeType: 'text/html',
            dataURL: 'data:text/html;base64,PHNjcmlwdD4=',
            created: 1,
          },
        },
      },
      {
        page_id: board.id,
        version: 1,
        files: {
          xss: {
            id: 'xss',
            mimeType: 'image/svg+xml',
            dataURL: `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')}`,
            created: 1,
          },
        },
      },
    ]

    for (const args of badCalls) {
      const res = await call(writer.token, 'update_whiteboard', args)
      expect(res.status, `expected 400 for ${JSON.stringify(args)}`).toBe(400)
    }
    expect(
      (
        await call(writer.token, 'get_whiteboard', {
          page_id: board.id,
          extra: 1,
        })
      ).status,
    ).toBe(400)

    const unchanged = await getPageView(owner.user.id, board.id)
    expect(unchanged.drawing?.version).toBe(1)
    expect(unchanged.title).toBe('Strict Board')

    // Combined scene exceeding DRAWING_MAX_BYTES when preserving stored image files returns 413
    const bigPng = `data:image/png;base64,${'A'.repeat(1_800_000)}`
    const seeded = await postDrawing(writer.token, {
      pageId: board.id,
      version: 1,
      elements: [
        { id: 'big-img', type: 'image', fileId: 'big-file', x: 0, y: 0 },
      ],
      appState: {},
      files: sampleFiles('big-file', bigPng),
    })
    expect(seeded.status).toBe(200)
    const tooBig = await parseTool(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 2,
        elements: [
          { id: 'big-img', type: 'image', fileId: 'big-file', x: 0, y: 0 },
          {
            id: 'big-txt',
            type: 'text',
            text: 'x'.repeat(350_000),
            x: 1,
            y: 1,
          },
        ],
      }),
    )
    expect(tooBig.status).toBe(413)
    expect((await getPageView(owner.user.id, board.id)).drawing?.version).toBe(
      2,
    )
    expect(DRAWING_MAX_BYTES).toBe(2 * 1024 * 1024)
  })

  it('supports clean SVG files, image deletion, blank title normalization, and update_page interop', async () => {
    const owner = await createUser('Interop Board Owner')
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'Interop Board',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'interop',
      scope: 'read_write',
    })

    // Clean SVG file is accepted and round-trips through get_whiteboard
    const svgData = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>')}`
    const svgEl = {
      id: 'svg-img',
      type: 'image',
      fileId: 'svg-1',
      x: 0,
      y: 0,
      width: 20,
      height: 20,
    }
    const savedSvg = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 1,
        elements: [svgEl],
        files: {
          'svg-1': {
            id: 'svg-1',
            mimeType: 'image/svg+xml',
            dataURL: svgData,
            created: 1_700_000_000_000,
          },
        },
      }),
    )
    expect(savedSvg.status).toBe(200)
    expect(savedSvg.data.version).toBe(2)
    expect(savedSvg.data.files?.['svg-1']?.dataURL).toBe(svgData)

    // Marking image as isDeleted: true with empty files succeeds and prunes stored files
    const deletedImg = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 2,
        elements: [{ ...svgEl, isDeleted: true }],
        files: {},
      }),
    )
    expect(deletedImg.status).toBe(200)
    expect(deletedImg.data.version).toBe(3)
    expect(deletedImg.data.files).toEqual({})

    // Blank title normalizes to 'Untitled'
    const untitled = await parseTool<WhiteboardResult>(
      await call(writer.token, 'update_whiteboard', {
        page_id: board.id,
        version: 3,
        title: '   ',
      }),
    )
    expect(untitled.status).toBe(200)
    expect(untitled.data.title).toBe('Untitled')
    expect(untitled.data.version).toBe(4)

    // Interop with get_page / update_page: update_whiteboard advances updated_at so stale update_page 409s
    const pageBefore = await parseTool<{ updated_at?: string; title?: string }>(
      await call(writer.token, 'get_page', { page_id: board.id }),
    )
    const staleStamp = new Date(
      Date.parse(String(pageBefore.data.updated_at)) - 1000,
    ).toISOString()
    const stalePageUpdate = await call(writer.token, 'update_page', {
      page_id: board.id,
      title: 'Stale Title',
      updated_at: staleStamp,
    })
    expect(stalePageUpdate.status).toBe(409)

    // Fresh update_page renames whiteboard without touching drawing scene or version
    const renamed = await parseTool<{ title?: string; body?: string }>(
      await call(writer.token, 'update_page', {
        page_id: board.id,
        title: 'Renamed via Page Tool',
        body: 'ignored body',
        updated_at: pageBefore.data.updated_at,
      }),
    )
    expect(renamed.status).toBe(200)
    expect(renamed.data.title).toBe('Renamed via Page Tool')
    expect(renamed.data.body).toBe(WHITEBOARD_PLACEHOLDER)
    const afterRename = await parseTool<WhiteboardResult>(
      await call(writer.token, 'get_whiteboard', { page_id: board.id }),
    )
    expect(afterRename.data.title).toBe('Renamed via Page Tool')
    expect(afterRename.data.version).toBe(4)
  })

  it('supports SSE responses for get_whiteboard and update_whiteboard', async () => {
    const owner = await createUser('SSE Board Owner')
    const board = await createPage(owner.user.id, {
      spaceId: owner.space.id,
      title: 'SSE Board',
      kind: 'whiteboard',
    })
    const writer = await createApiToken(owner.user.id, {
      name: 'sse',
      scope: 'read_write',
    })

    const parseSse = async (res: Response) => {
      const raw = await res.text()
      const line = raw.split('\n').find((entry) => entry.startsWith('data: '))
      const rpc = JSON.parse((line ?? '').slice('data: '.length)) as {
        result?: { content?: Array<{ text?: string }> }
      }
      return JSON.parse(
        rpc.result?.content?.[0]?.text ?? '{}',
      ) as WhiteboardResult
    }

    const getRes = await call(
      writer.token,
      'get_whiteboard',
      { page_id: board.id },
      'text/event-stream',
    )
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('content-type')).toBe('text/event-stream')
    expect((await parseSse(getRes)).title).toBe('SSE Board')

    const updateRes = await call(
      writer.token,
      'update_whiteboard',
      {
        page_id: board.id,
        version: 1,
        elements: [{ id: 'sse-1', type: 'rectangle', x: 10, y: 10 }],
      },
      'text/event-stream',
    )
    expect(updateRes.status).toBe(200)
    expect(updateRes.headers.get('content-type')).toBe('text/event-stream')
    const sseUpdated = await parseSse(updateRes)
    expect(sseUpdated.version).toBe(2)
    expect(sseUpdated.elements).toHaveLength(1)
  })
})
