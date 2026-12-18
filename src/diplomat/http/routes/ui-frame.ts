import type { FastifyInstance } from 'fastify';
import { getFrame } from '../../../controllers/dashboards.js';
import { scopedFor, type Tenancy } from '../../../controllers/deps.js';
import { authErrors } from '../../../models/auth/errors.js';
import { UI_FRAME_PATH } from '../auth-paths.js';
import { frameHeaders, isSafeOrigin, renderFramePage } from '../frame-page.js';
import { HTML_CONTENT_TYPE } from '../ui-files.js';
import { pathParam, replyError } from '../respond.js';

/**
 * An agent-saved dashboard as a full page for its sandboxed frame (ADR-041 §1, Feature Design 029 §2). Not a
 * `RouteDefinition`: a browser-facing page like the rest of `/ui`, so it is not part of the `/api` document. The
 * proxy listener mounts no `/ui`, so this page is on the main port only; a bundled dashboard is unknown here.
 */
export const registerFrameRoute = (app: FastifyInstance, tenancy: Tenancy): void => {
  app.get(UI_FRAME_PATH, async (req, reply) => {
    if (!req.principal) return replyError(reply, authErrors.unauthenticated);
    const origin = `${req.protocol}://${req.host}`;
    if (!isSafeOrigin(origin)) return replyError(reply, authErrors.unknownOrigin);
    const { deps } = scopedFor(tenancy, req.principal);
    const result = await getFrame(deps, pathParam(req, 'name'));
    return result.match(
      (frame) => reply.headers(frameHeaders(origin)).type(HTML_CONTENT_TYPE).send(renderFramePage(frame)),
      (error) => replyError(reply, error),
    );
  });
};
