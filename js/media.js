// 本地相机和压缩水印。时间明确标为本机时间，不能替代服务端可信取证。
(function () {
  let closeActive = null;
  function draw(source, width, height, info, sourceKind, options = {}) {
    const scale = Math.min(1, (options.maxEdge || 900) / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(320, Math.round(width * scale));
    canvas.height =
      Math.round((height * canvas.width) / width) + (info ? 92 : 0);
    const ctx = canvas.getContext("2d");
    const pictureHeight = canvas.height - (info ? 92 : 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, pictureHeight);
    ctx.drawImage(source, 0, 0, canvas.width, pictureHeight);
    if (info) {
      ctx.fillStyle = "#18211D";
      ctx.fillRect(0, pictureHeight, canvas.width, 92);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "16px sans-serif";
      ctx.fillText(
        "订单 " + info.id + " · " + info.stage,
        12,
        pictureHeight + 24,
      );
      ctx.fillText(
        new Date().toLocaleString("zh-CN", { hour12: false }) + " · 本机时间",
        12,
        pictureHeight + 50,
      );
      ctx.font = "13px sans-serif";
      ctx.fillText(
        (sourceKind === "camera" ? "站内相机" : "上传照片") +
          " · 演示水印，非服务器时间",
        12,
        pictureHeight + 76,
      );
    }
    const maxLength = options.maxLength || 700000;
    let data = canvas.toDataURL("image/jpeg", options.quality || 0.72);
    if (data.length > maxLength) data = canvas.toDataURL("image/jpeg", 0.48);
    if (data.length > maxLength && options.maxLength && Math.max(width, height) * scale > 900)
      return draw(source, width, height, info, sourceKind, { ...options, maxEdge: Math.max(900, Math.floor(Math.max(width, height) * scale * 0.75)) });
    if (data.length > maxLength) throw new Error("图片较大，请选择更小的照片");
    return { data, source: sourceKind };
  }
  async function fromFile(file, info, options) {
    if (!file) return null;
    if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024)
      throw new Error("请选择 20 MB 以内的图片");
    const image = new Image(),
      url = URL.createObjectURL(file);
    try {
      image.src = url;
      await image.decode();
      return draw(
        image,
        image.naturalWidth,
        image.naturalHeight,
        info,
        "upload",
        options,
      );
    } catch (e) {
      throw new Error("图片无法读取：" + e.message);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function fromQrFile(file) {
    if (!file) return undefined;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)
      throw new Error("收款码请选择 10 MB 以内的 PNG、JPG 或 WebP 图片");
    const image = new Image(), url = URL.createObjectURL(file);
    try {
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/png");
      if (data.length > 700000) throw new Error("图片较大，请裁剪为清晰完整的收款码后再上传");
      return { data, source: "upload" };
    } finally { URL.revokeObjectURL(url); }
  }
  function capture(id, stage) {
    if (closeActive) closeActive();
    return new Promise((resolve, reject) => {
      let stream = null,
        done = false;
      const dialog = document.createElement("dialog");
      dialog.className = "camera-dialog";
      dialog.innerHTML =
        '<h2>交付凭证</h2><p class="note">请避开无关人脸、完整手机号和取餐码。照片不等于签收。</p><video autoplay playsinline muted></video><p class="camera-status" role="status">可使用站内相机；无法调用相机时可上传照片。</p><div class="row"><button type="button" class="btn camera-start">开启相机</button><button type="button" class="btn camera-shot" disabled>拍照并提交</button><button type="button" class="btn ghost camera-close">取消</button></div><label class="form">或上传照片（标记为上传凭证）<input type="file" accept="image/*" capture="environment"></label>';
      dialog.querySelector("h2").textContent = "订单 " + id + " · " + stage;
      const video = dialog.querySelector("video"),
        status = dialog.querySelector(".camera-status");
      function finish(value, error) {
        if (done) return;
        done = true;
        stream?.getTracks().forEach((t) => t.stop());
        dialog.close();
        dialog.remove();
        closeActive = null;
        if (error) reject(error);
        else resolve(value);
      }
      closeActive = () => finish(null);
      dialog.querySelector(".camera-close").onclick = () => finish(null);
      dialog.addEventListener("cancel", (e) => {
        e.preventDefault();
        finish(null);
      });
      dialog.querySelector(".camera-start").onclick = async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          if (!navigator.mediaDevices?.getUserMedia)
            throw new Error(
              "当前环境不支持相机，请用 localhost / HTTPS 打开，或选择上传照片",
            );
          const result = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment" },
            audio: false,
          });
          if (done) {
            result.getTracks().forEach((t) => t.stop());
            return;
          }
          stream = result;
          video.srcObject = stream;
          await video.play();
          dialog.querySelector(".camera-shot").disabled = false;
          status.textContent =
            "准备好后拍照，将添加订单编号、阶段和本机时间水印。";
        } catch (error) {
          status.textContent = error.message;
          button.disabled = false;
        }
      };
      dialog.querySelector(".camera-shot").onclick = () => {
        try {
          if (!video.videoWidth) throw new Error("相机尚未准备好");
          finish(
            draw(
              video,
              video.videoWidth,
              video.videoHeight,
              { id, stage },
              "camera",
            ),
          );
        } catch (e) {
          status.textContent = e.message;
        }
      };
      dialog.querySelector("input").onchange = async (e) => {
        try {
          const p = await fromFile(e.target.files[0], { id, stage });
          if (p) finish(p);
        } catch (error) {
          status.textContent = error.message;
        }
      };
      document.body.append(dialog);
      dialog.showModal();
    });
  }
  window.Media = {
    fromFile,
    fromQrFile,
    capture,
    close: () => closeActive?.(),
    busy: () => !!closeActive,
  };
})();
