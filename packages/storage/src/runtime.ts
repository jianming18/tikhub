import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  ApiFailure,
  ERROR_CODES,
  r2PutSeconds,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import {
  attachmentDisposition,
  decryptSecret,
  r2ClientDefaults,
  r2Endpoint,
} from "@tikhub/shared/server";

export type StorageClient = S3Client;

export type StorageNode = {
  id: string;
  status: string;
  accountId: string;
  bucket: string;
  accessKeyEncrypted: string;
  secretKeyEncrypted: string;
};

export const uploadUrlSeconds = r2PutSeconds;
export const uploadCleanupBufferSeconds = 300;
export const downloadUrlSeconds = 5 * 60;

export function invalidUpload() {
  return new ApiFailure(
    ERROR_CODES.VALIDATION_ERROR,
    "Uploaded object does not match the reservation",
  );
}

export function createStorageRuntime({
  env,
}: {
  env: () => { ENCRYPTION_MASTER_KEY: string };
}) {
  function storageClient(node: StorageNode) {
    if (node.status === storageNodeStatusSchema.enum.disabled) {
      throw new ApiFailure(
        ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        "Storage node is disabled",
      );
    }
    const master = env().ENCRYPTION_MASTER_KEY;
    return new S3Client({
      endpoint: r2Endpoint(node.accountId),
      ...r2ClientDefaults,
      requestChecksumCalculation: "WHEN_REQUIRED",
      credentials: {
        accessKeyId: decryptSecret(node.accessKeyEncrypted, master),
        secretAccessKey: decryptSecret(node.secretKeyEncrypted, master),
      },
    });
  }

  async function withClient<T>(
    node: StorageNode,
    run: (client: S3Client) => Promise<T>,
  ) {
    const client = storageClient(node);
    try {
      return await run(client);
    } finally {
      client.destroy();
    }
  }

  async function createPresignedPutUrl(
    node: StorageNode,
    key: string,
    length: number,
    mimeType: string,
    expiresIn = uploadUrlSeconds,
  ) {
    const client = storageClient(node);
    try {
      return await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: node.bucket,
          Key: key,
          ContentLength: length,
          ContentType: mimeType,
          IfNoneMatch: "*",
        }),
        {
          expiresIn,
          signableHeaders: new Set([
            "content-type",
            "content-length",
            "if-none-match",
          ]),
        },
      );
    } finally {
      client.destroy();
    }
  }

  async function createPresignedGetUrls(
    node: StorageNode,
    keys: string[],
    downloadName?: string,
  ) {
    const client = storageClient(node);
    try {
      return await Promise.all(
        keys.map((key) =>
          getSignedUrl(
            client,
            new GetObjectCommand({
              Bucket: node.bucket,
              Key: key,
              ResponseContentDisposition: downloadName
                ? attachmentDisposition(downloadName)
                : undefined,
            }),
            { expiresIn: downloadUrlSeconds },
          ),
        ),
      );
    } finally {
      client.destroy();
    }
  }

  async function createPresignedGetUrl(
    node: StorageNode,
    key: string,
    downloadName?: string,
  ) {
    return (await createPresignedGetUrls(node, [key], downloadName))[0];
  }

  async function headObject(node: StorageNode, key: string) {
    const client = storageClient(node);
    try {
      return await client.send(
        new HeadObjectCommand({ Bucket: node.bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(10_000) },
      );
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      if (status === 404) throw invalidUpload();
      throw new ApiFailure(
        ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        "Storage node could not verify the object",
      );
    } finally {
      client.destroy();
    }
  }

  async function readSmallObject(
    node: StorageNode,
    key: string,
    size: number,
    objectSize = size,
  ) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > objectSize)
      throw invalidUpload();
    const client = storageClient(node);
    try {
      const { Body, ContentLength, ContentRange, $metadata } =
        await client.send(
          new GetObjectCommand({
            Bucket: node.bucket,
            Key: key,
            Range: `bytes=0-${size - 1}`,
          }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );
      if (!Body) throw invalidUpload();
      const reader = Body.transformToWebStream().getReader();
      try {
        // A prefix must belong to the same complete object we inspected with HEAD.
        if (
          ContentLength !== size ||
          ((objectSize !== size ||
            ContentRange !== undefined ||
            $metadata?.httpStatusCode === 206) &&
            ContentRange !== `bytes 0-${size - 1}/${objectSize}`)
        )
          throw invalidUpload();
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            if (offset !== size) throw invalidUpload();
            return bytes;
          }
          if (offset + value.length > size) throw invalidUpload();
          bytes.set(value, offset);
          offset += value.length;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === 404
      )
        throw invalidUpload();
      throw new ApiFailure(
        ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        "Storage node could not read the object",
      );
    } finally {
      client.destroy();
    }
  }

  async function tourStream(
    node: StorageNode,
    key: string,
    start: number,
    end: number,
    signal: AbortSignal,
  ) {
    const client = storageClient(node);
    try {
      const result = await client.send(
        new GetObjectCommand({
          Bucket: node.bucket,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
        { abortSignal: signal },
      );
      if (
        !result.Body ||
        result.ContentLength !== end - start + 1 ||
        !result.ContentRange?.startsWith(`bytes ${start}-${end}/`)
      )
        throw invalidUpload();
      const reader = result.Body.transformToWebStream().getReader();
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const next = await reader.read();
            if (next.done) {
              controller.close();
              client.destroy();
            } else controller.enqueue(next.value);
          } catch {
            client.destroy();
            controller.error(new Error("Asset read failed"));
          }
        },
        async cancel() {
          client.destroy();
          await reader.cancel().catch(() => undefined);
        },
      });
    } catch {
      client.destroy();
      throw new ApiFailure(
        ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        "Asset unavailable",
      );
    }
  }

  function listMultipartUploads(
    client: S3Client,
    node: StorageNode,
    objectKey: string,
  ) {
    return client.send(
      new ListMultipartUploadsCommand({
        Bucket: node.bucket,
        Prefix: objectKey,
        MaxUploads: 2,
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
  }

  function createMultipartUpload(
    client: S3Client,
    node: StorageNode,
    objectKey: string,
    mimeType: string,
  ) {
    return client.send(
      new CreateMultipartUploadCommand({
        Bucket: node.bucket,
        Key: objectKey,
        ContentType: mimeType,
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
  }

  function signUploadPart(
    client: S3Client,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    partNumber: number,
    contentLength: number | undefined,
    expiresIn = uploadUrlSeconds,
  ) {
    return getSignedUrl(
      client,
      new UploadPartCommand({
        Bucket: node.bucket,
        Key: objectKey,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: contentLength,
      }),
      {
        expiresIn,
        signableHeaders: new Set(["content-length"]),
      },
    );
  }

  function listParts(
    client: S3Client,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    marker?: string,
  ) {
    return client.send(
      new ListPartsCommand({
        Bucket: node.bucket,
        Key: objectKey,
        UploadId: uploadId,
        PartNumberMarker: marker,
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
  }

  function completeMultipartUpload(
    client: S3Client,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    parts: { PartNumber: number; ETag: string }[],
  ) {
    return client.send(
      new CompleteMultipartUploadCommand({
        Bucket: node.bucket,
        Key: objectKey,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts },
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
  }

  return {
    storageClient,
    withClient,
    createPresignedPutUrl,
    createPresignedGetUrl,
    createPresignedGetUrls,
    headObject,
    readSmallObject,
    tourStream,
    listMultipartUploads,
    createMultipartUpload,
    signUploadPart,
    listParts,
    completeMultipartUpload,
  };
}
