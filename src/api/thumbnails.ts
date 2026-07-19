import { getBearerToken, validateJWT } from "../auth";
import { respondWithJSON } from "./json";
import { getVideo, updateVideo } from "../db/videos";
import type { ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, NotFoundError, UserForbiddenError } from "./errors";

type Thumbnail = {
  data: ArrayBuffer;
  mediaType: string;
};


export async function handlerUploadThumbnail(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  if (!videoId) {
    throw new BadRequestError("Invalid video ID");
  }

  const token = getBearerToken(req.headers);
  const userID = validateJWT(token, cfg.jwtSecret);

  console.log("uploading thumbnail for video", videoId, "by user", userID);

    const data = await req.formData()
    const image = data.get("thumbnail")

    if (!(image instanceof File)) {
      throw new BadRequestError("Invalid file")
    }

    const MAX_UPLOAD_SIZE = 10 << 20

    if (image.size > MAX_UPLOAD_SIZE) {
      throw new BadRequestError("File size should be less than 10MB"  )
    }

    const mediaType = image.type

    const imageData = await image.arrayBuffer()
    const imageBuffer = Buffer.from(imageData).toString("base64")

    const video = getVideo(cfg.db, videoId)

    if (video?.userID != userID) {
      throw new UserForbiddenError('Invalid Resource')
    }

    // const thumbnailURL = `http://localhost:${cfg.port}/api/thumbnails/${video.id}`
    const thumbnailURL = `data:${mediaType};base64,${imageBuffer}`

    video.thumbnailURL = thumbnailURL

    updateVideo(cfg.db, video)

  return respondWithJSON(200, video);
}
