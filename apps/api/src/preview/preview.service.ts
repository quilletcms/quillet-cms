import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { FieldValidationException, FORM_FIELD } from '../common/errors/field-error'
import { resolveLocale } from '../documents/inputs'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import type { ProjectDocument } from '../projects/schemas/project.schema'
import { COULD_NOT_OPEN, NO_PREVIEW_URL, NO_SUCH_DOCUMENT } from './inputs'
import { PreviewTokenSigner } from './preview-token'
import { previewUrlWith, type PreviewTokenView } from './views'

@Injectable()
export class PreviewService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    private readonly signer: PreviewTokenSigner,
  ) {}

  /**
   * A pass to one draft, and the address to open it at.
   *
   * The order of the three refusals is deliberate: preview URL, then locale,
   * then key. The preview URL is checked first because it is the one refusal
   * with an instruction attached and it is true of the environment whatever
   * document was asked for — an editor who has not set one should be told to
   * set one, not told that the key they are looking at does not exist. The
   * locale is resolved here rather than by the caller for exactly that reason:
   * resolved a line earlier, a locale this project does not have would answer
   * before the environment's own refusal had been reached. The key is checked
   * last, against the row rather than against the grammar: a key that cannot
   * exist and a key that does not get the same 404, which is also what the
   * delivery API answers.
   *
   * Nothing is written. A token is not a row, and minting one leaves no trace
   * for a later read to have to agree with.
   */
  async mint(
    project: ProjectDocument,
    environment: EnvironmentDocument,
    key: string,
    requested: string | undefined,
  ): Promise<PreviewTokenView> {
    const previewUrl = environment.previewUrl ?? null
    if (previewUrl === null) {
      throw new FieldValidationException({ [FORM_FIELD]: NO_PREVIEW_URL }, COULD_NOT_OPEN)
    }
    const locale = resolveLocale(project, requested, COULD_NOT_OPEN)

    // Deleted rows excluded, published or not: `draft or published` (§5) means
    // "the environment has this document", and a soft-deleted one it does not.
    const exists = await this.documents
      .exists({
        projectId: project._id,
        envId: environment._id as Types.ObjectId,
        key,
        locale,
        deletedAt: null,
      })
      .exec()
    if (!exists) throw new NotFoundException(NO_SUCH_DOCUMENT)

    const { token, exp } = this.signer.mint({
      projectId: project._id.toString(),
      envId: environment._id.toString(),
      key,
      locale,
    })
    return {
      token,
      expiresAt: new Date(exp * 1000),
      url: previewUrlWith(previewUrl, token, key, locale),
    }
  }
}
