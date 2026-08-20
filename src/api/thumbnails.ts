import { getBearerToken, validateJWT } from "../auth";
import { respondWithJSON } from "./json";
import { getVideo, updateVideo } from "../db/videos";
import type { ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, NotFoundError, UserForbiddenError } from "./errors";
import path from "path"
import crypto from "crypto"

type Thumbnail = {
  data: ArrayBuffer;
  mediaType: string;
};

const validTypes = ["image/jpeg", "image/png"]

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

  if (!validTypes.includes(mediaType)) {
      throw new BadRequestError(" Invalid file type")
  }

  const imageData = await image.arrayBuffer()
  const extension = image.name.split(".")[1].toLowerCase()

  const video = getVideo(cfg.db, videoId)

  if (!video) {
    throw new NotFoundError("Couldn't find video");
  }

  if (video?.userID != userID) {
    throw new UserForbiddenError('Invalid Resource')
  }

  // const thumbnailURL = `http://localhost:${cfg.port}/api/thumbnails/${video.id}`
  // const thumbnailURL = `data:${mediaType};base64,${imageBuffer}`
  const fileName = crypto.randomBytes(32).toString("base64url")
  const thumbnailURL = `http://localhost:${cfg.port}/assets/${fileName}.${extension}`

  // write to file
  const imagePath = path.join(process.cwd(), "assets", `${fileName}.${extension}`)
  await Bun.write(imagePath, imageData)

  video.thumbnailURL = thumbnailURL

  updateVideo(cfg.db, video)

  return respondWithJSON(200, video);
}
