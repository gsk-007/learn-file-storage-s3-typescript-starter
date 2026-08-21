import { respondWithJSON } from "./json";

import { type ApiConfig } from "../config";
import { spawn, type BunRequest } from "bun";
import { BadRequestError, NotFoundError, UserForbiddenError } from "./errors";
import { getBearerToken, validateJWT } from "../auth";
import { getVideo, updateVideo, type Video } from "../db/videos";
import path from "path"
import { rm } from "fs/promises";

const getVideoAspectRatio = async (filePath: string) => {
  const proc = spawn({
    cmd: ["ffprobe",
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height",
      "-of", "json",
      filePath],
    stdout: "pipe",
    stderr: "pipe"
  })

  const stdoutText = await new Response(proc.stdout).text();
  const stderrText = await new Response(proc.stderr).text();
  const exitCode = await proc.exited
  if (exitCode !== 0) {
    // handle errors
    throw new Error(`ffprobe error: ${stderrText}`);
  }
  const output = JSON.parse(stdoutText)
  if (!output.streams || output.streams.length === 0) {
    throw new Error("No video streams found");
  }

  const { width, height } = output.streams[0];

  const ratio = width / height;

  if (Math.abs(ratio - 16 / 9) < 0.05) {
    return "landscape";
  }

  if (Math.abs(ratio - 9 / 16) < 0.05) {
    return "portrait";
  }

  return "other";
}

// Processes a vidoe file for fast start playback.
const processVideoForFastStart = async (inputFilePath: string) => {
  const outputFilePath = inputFilePath + ".processed"

  const proc = spawn({
    cmd: ["ffmpeg",
      "-i", inputFilePath,
      "-movflags", "faststart",
      "-map_metadata", "0",
      "-codec", "copy",
      "-f", "mp4", outputFilePath],
    stdout: "pipe",
    stderr: "pipe"
  })

  const stderrText = await new Response(proc.stderr).text();
  const exitCode = await proc.exited

  if (exitCode !== 0) {
    // handle errors
    throw new Error(`ffmpeg error: ${stderrText}`);
  }

  return outputFilePath
}

const generatePresignedURL = (cfg: ApiConfig, key: string, expireTime: number) => {
  return cfg.s3Client.presign(key, {
    expiresIn: expireTime
  })
}

export const dbVideoToSignedVideo = (cfg: ApiConfig, video: Video) => {
  video.videoURL = generatePresignedURL(cfg, video.videoURL!, 3600)
  return video
}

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

  let video = getVideo(cfg.db, videoId)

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

  const fileName = `${videoId}.mp4`

  // save the upload file to a temporary file on disk
  const tempFilePath = path.join(process.cwd(), "tmp", fileName)
  await Bun.write(tempFilePath, media)

  // upload to s3
  const aspect = await getVideoAspectRatio(tempFilePath)

  const key = `${aspect}/${fileName}`
  const s3file = cfg.s3Client.file(key)
  const processedFilePath = await processVideoForFastStart(tempFilePath)
  const localFile = Bun.file(processedFilePath);

  await s3file.write(localFile, {
    type: 'video/mp4'
  })

  // const videoURL = `https://${cfg.s3Bucket}.s3.${cfg.s3Region}.amazonaws.com/${key}`
  const videoURL = `${key}`

  video.videoURL = videoURL
  updateVideo(cfg.db, video)

  video = dbVideoToSignedVideo(cfg, video)
  await Promise.all([rm(tempFilePath, { force: true }), rm(processedFilePath, { force: true })]);

  return respondWithJSON(200, video);
}
