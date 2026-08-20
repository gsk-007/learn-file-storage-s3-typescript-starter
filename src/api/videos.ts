import { respondWithJSON } from "./json";

import { type ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, NotFoundError, UserForbiddenError } from "./errors";
import { getBearerToken, validateJWT } from "../auth";
import { getVideo, updateVideo } from "../db/videos";
import path from "path"
import { rm } from "fs/promises";



export async function handlerUploadVideo(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  const MAX_UPLOAD_SIZE = 1 << 30
  const validTypes = "video/mp4"

  if (!videoId) {
    throw new BadRequestError("Invalid video ID")
  }

  const token = getBearerToken(req.headers);
  const userID = validateJWT(token, cfg.jwtSecret);

  console.log("uploading thumbnail for video", videoId, "by user", userID);

  const video = getVideo(cfg.db, videoId)

  if (!video) {
    throw new NotFoundError("Couldn't find video");
  }

  if (video?.userID != userID) {
    throw new UserForbiddenError('Invalid Resource')
  }

  const data = await req.formData()
  const media = data.get("video")

  // check if its a file
  if (!(media instanceof File)) {
    throw new BadRequestError("Invalid file")
  }

  // check the file size in in limit
  if (media.size > MAX_UPLOAD_SIZE) {
    throw new BadRequestError("File size should be less than 1GB"  )
  }

  // check the file mime type
  if (!validTypes.includes(media.type)) {
      throw new BadRequestError(" Invalid file type, only MP4 is allowed")
  }

  const fileName = videoId
  const extension = 'mp4'
  const key = `${fileName}.${extension}`

  // save the upload file to a temporary file on disk
  const tempFilePath = path.join(process.cwd(), "tmp", key)
  await Bun.write(tempFilePath, media)

  // upload to s3
  const s3file = cfg.s3Client.file(key)
  const localFile = Bun.file(tempFilePath);

  await s3file.write(localFile, {
    type: 'video/mp4'
  })

  const videoURL = `https://${cfg.s3Bucket}.s3.${cfg.s3Region}.amazonaws.com/${key}`

  video.videoURL = videoURL
  updateVideo(cfg.db, video)

  await Promise.all([rm(tempFilePath, { force: true })]);

  return respondWithJSON(200, video);
}
