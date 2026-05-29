import { sendJson } from '../ai-gateway/shared'
import { requireCurrentSessionUser } from '../auth/session'
import { isPrismaConfigured } from '../db/prisma'
import { WORKFLOW_DEFINITIONS_BASE_PATH } from './constants'
import {
  autosaveWorkflowDefinitionDraft,
  createWorkflowDefinition,
  createWorkflowDefinitionVersion,
  deleteWorkflowDefinition,
  getWorkflowDefinitionDetail,
  listWorkflowDefinitions,
  publishWorkflowDefinition,
  updateWorkflowDefinition,
} from './service'
import {
  readWorkflowDefinitionBody,
  sendWorkflowDefinitionError,
  type WorkflowDefinitionCreatePayload,
  type WorkflowDefinitionPublishPayload,
  type WorkflowDefinitionUpdatePayload,
  type WorkflowDefinitionVersionPayload,
} from './shared'

const MAX_PAGE_SIZE = 50
const MAX_KEYWORD_LENGTH = 200
const MAX_WORKFLOW_ID_LENGTH = 128

const matchWorkflowDetailPath = (requestPath: string) => {
  const matched = requestPath.match(/^\/api\/workflows\/([^/]+)$/)
  if (!matched) {
    return null
  }

  return {
    workflowId: decodeURIComponent(matched[1]),
  }
}

const matchWorkflowVersionsPath = (requestPath: string) => {
  const matched = requestPath.match(/^\/api\/workflows\/([^/]+)\/versions$/)
  if (!matched) {
    return null
  }

  return {
    workflowId: decodeURIComponent(matched[1]),
  }
}

const matchWorkflowPublishPath = (requestPath: string) => {
  const matched = requestPath.match(/^\/api\/workflows\/([^/]+)\/publish$/)
  if (!matched) {
    return null
  }

  return {
    workflowId: decodeURIComponent(matched[1]),
  }
}

const matchWorkflowDraftPath = (requestPath: string) => {
  const matched = requestPath.match(/^\/api\/workflows\/([^/]+)\/draft$/)
  if (!matched) {
    return null
  }

  return {
    workflowId: decodeURIComponent(matched[1]),
  }
}

const logWorkflowRequestError = (detail: Record<string, unknown>) => {
  console.error('[workflow-definitions][request-error]', JSON.stringify(detail))
}

const isValidWorkflowId = (id: string) => {
  return id.length > 0 && id.length <= MAX_WORKFLOW_ID_LENGTH
}

const validateWorkflowId = (match: { workflowId: string } | null, res: any) => {
  if (!match) {
    return null
  }

  if (!isValidWorkflowId(match.workflowId)) {
    sendWorkflowDefinitionError(res, 400, '工作流 ID 格式不合法')
    return null
  }

  return match
}

const classifyErrorStatus = (error: Error) => {
  const message = error.message || ''

  if (message.includes('不能为空') || message.includes('不合法')) {
    return 400
  }

  if (message.includes('不存在')) {
    return 404
  }

  if (message.includes('没有权限') || message.includes('不允许')) {
    return 403
  }

  return 500
}

const readValidatedBody = async <T>(req: any, res: any): Promise<T | null> => {
  let payload: unknown
  try {
    payload = await readWorkflowDefinitionBody<T>(req)
  } catch {
    sendWorkflowDefinitionError(res, 400, '请求体 JSON 格式不合法')
    return null
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    sendWorkflowDefinitionError(res, 400, '请求体必须是一个 JSON 对象')
    return null
  }

  return payload as T
}

const sanitizePageParam = (raw: string | null, fallback: number) => {
  const value = Number(raw || fallback)
  if (!Number.isFinite(value) || value < 1) {
    return fallback
  }
  return Math.round(value)
}

// 处理工作流定义与版本相关请求。
export const handleWorkflowDefinitionsRequest = async (req: any, res: any) => {
  let currentUser: { id: string } | null = null
  const rawUrl = String(req.url || '')

  try {
    if (!isPrismaConfigured()) {
      sendWorkflowDefinitionError(res, 500, '缺少 DATABASE_URL，暂时无法使用工作流定义能力。')
      return
    }

    currentUser = await requireCurrentSessionUser(req, res)
    if (!currentUser) {
      return
    }

    const requestUrl = new URL(rawUrl, 'http://localhost')
    const requestPath = requestUrl.pathname
    const workflowDetailMatch = matchWorkflowDetailPath(requestPath)
    const workflowVersionsMatch = matchWorkflowVersionsPath(requestPath)
    const workflowPublishMatch = matchWorkflowPublishPath(requestPath)
    const workflowDraftMatch = matchWorkflowDraftPath(requestPath)

    if (req.method === 'GET' && requestPath === WORKFLOW_DEFINITIONS_BASE_PATH) {
      const keyword = requestUrl.searchParams.get('keyword') || undefined
      if (keyword && keyword.length > MAX_KEYWORD_LENGTH) {
        sendWorkflowDefinitionError(res, 400, `搜索关键词不能超过 ${MAX_KEYWORD_LENGTH} 个字符`)
        return
      }

      const data = await listWorkflowDefinitions({
        scene: requestUrl.searchParams.get('scene') || undefined,
        status: requestUrl.searchParams.get('status') || undefined,
        keyword,
        page: sanitizePageParam(requestUrl.searchParams.get('page'), 1),
        pageSize: Math.min(sanitizePageParam(requestUrl.searchParams.get('pageSize'), 12), MAX_PAGE_SIZE),
      }, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data })
      return
    }

    if (req.method === 'POST' && requestPath === WORKFLOW_DEFINITIONS_BASE_PATH) {
      const payload = await readValidatedBody<WorkflowDefinitionCreatePayload>(req, res)
      if (!payload) {
        return
      }

      const data = await createWorkflowDefinition(payload, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流已创建' })
      return
    }

    if (req.method === 'GET' && workflowDetailMatch) {
      const match = validateWorkflowId(workflowDetailMatch, res)
      if (!match) {
        return
      }

      const data = await getWorkflowDefinitionDetail(match.workflowId, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data })
      return
    }

    if (req.method === 'PATCH' && workflowDetailMatch) {
      const match = validateWorkflowId(workflowDetailMatch, res)
      if (!match) {
        return
      }

      const payload = await readValidatedBody<WorkflowDefinitionUpdatePayload>(req, res)
      if (!payload) {
        return
      }

      const data = await updateWorkflowDefinition(match.workflowId, payload, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流已更新' })
      return
    }

    if (req.method === 'DELETE' && workflowDetailMatch) {
      const match = validateWorkflowId(workflowDetailMatch, res)
      if (!match) {
        return
      }

      const data = await deleteWorkflowDefinition(match.workflowId, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流已删除' })
      return
    }

    if (req.method === 'POST' && workflowVersionsMatch) {
      const match = validateWorkflowId(workflowVersionsMatch, res)
      if (!match) {
        return
      }

      const payload = await readValidatedBody<WorkflowDefinitionVersionPayload>(req, res)
      if (!payload) {
        return
      }

      const data = await createWorkflowDefinitionVersion(match.workflowId, payload, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流版本已保存' })
      return
    }

    if (req.method === 'PUT' && workflowDraftMatch) {
      const match = validateWorkflowId(workflowDraftMatch, res)
      if (!match) {
        return
      }

      const payload = await readValidatedBody<WorkflowDefinitionVersionPayload>(req, res)
      if (!payload) {
        return
      }

      const data = await autosaveWorkflowDefinitionDraft(match.workflowId, payload, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流草稿已自动保存' })
      return
    }

    if (req.method === 'POST' && workflowPublishMatch) {
      const match = validateWorkflowId(workflowPublishMatch, res)
      if (!match) {
        return
      }

      const payload = await readValidatedBody<WorkflowDefinitionPublishPayload>(req, res)
      if (!payload) {
        return
      }

      const data = await publishWorkflowDefinition(match.workflowId, payload, {
        currentUserId: currentUser.id,
      })
      sendJson(res, 200, { data, message: '工作流版本已发布' })
      return
    }

    sendWorkflowDefinitionError(res, 405, 'Method Not Allowed')
  } catch (error: any) {
    const statusCode = classifyErrorStatus(error)
    logWorkflowRequestError({
      method: req.method,
      url: rawUrl,
      currentUserId: currentUser?.id || null,
      errorMessage: error?.message || '处理工作流请求失败',
      errorStack: statusCode === 500 ? (error?.stack || null) : null,
    })
    sendWorkflowDefinitionError(res, statusCode, error?.message || '处理工作流请求失败')
  }
}
