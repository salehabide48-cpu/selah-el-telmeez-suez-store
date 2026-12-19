import { storeSupabase } from "./store-api.js";

const DRAFT_BUCKET = "store-stage-poster-drafts";
const PUBLIC_BUCKET = "store-stage-posters";
const MAX_FILE_SIZE = 2 * 1024 * 1024;
const $ = (selector) => document.querySelector(selector);

function message(node, text, error = false) {
  if (!node) return;
  node.textContent = text;
  node.classList.toggle("error", error);
}

async function verifiedAdmin() {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.user?.id) throw new Error("سجّل الدخول إلى لوحة الإدارة أولًا.");
  const [{ data: admin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
    storeSupabase.rpc("is_store_admin"),
    storeSupabase.rpc("has_store_admin_mfa")
  ]);
  if (adminError || mfaError || admin !== true || mfa !== true) {
    throw new Error("يلزم التحقق من PIN والبصمة قبل إدارة البوسترات.");
  }
  return session.user;
}

function posterImageUrl(row, signedUrl) {
  if (row.status === "draft" && signedUrl) return signedUrl;
  if (row.published_image_path) {
    return storeSupabase.storage.from(PUBLIC_BUCKET).getPublicUrl(row.published_image_path).data.publicUrl;
  }
  return "";
}

function renderPosterCards(rows) {
  const grid = $("#stagePosterAdminGrid");
  if (!grid) return;
  grid.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "لا توجد بوسترات محفوظة بعد. ابدأ بإنشاء مسودة جديدة.";
    grid.append(empty);
    return;
  }

  rows.forEach((row) => {
    const card = document.createElement("article");
    card.className = "stage-poster-admin-card";
    const image = document.createElement("img");
    image.className = "stage-poster-admin-image";
    image.alt = row.alt_text || "بوستر المتجر";
    const signed = row.signedUrl || "";
    const imageUrl = posterImageUrl(row, signed);
    if (imageUrl) image.src = imageUrl;
    else image.hidden = true;
    const details = document.createElement("div");
    details.className = "stage-poster-admin-details";
    const title = document.createElement("strong");
    title.textContent = (row.subject || "بوستر") + " — " + ({
      primary: "ابتدائي",
      preparatory: "إعدادي",
      secondary: "ثانوي"
    }[row.stage] || row.stage);
    const status = document.createElement("small");
    status.className = "muted";
    status.textContent = ({
      draft: "مسودة — لا تظهر للعملاء",
      published: "منشور حاليًا",
      archived: "تصميم سابق محفوظ"
    }[row.status] || row.status);
    details.append(title, status);
    card.append(image, details);

    if (row.status === "draft") {
      const publish = document.createElement("button");
      publish.type = "button";
      publish.className = "btn primary";
      publish.textContent = "معاينة ثم نشر هذا التصميم";
      publish.addEventListener("click", () => publishDraft(row, publish));
      card.append(publish);
    }
    grid.append(card);
  });
}

async function loadAdminPosters() {
  const status = $("#stagePosterAdminStatus");
  try {
    await verifiedAdmin();
    message(status, "جارٍ تحميل البوسترات والمسودات…");
    const { data, error } = await storeSupabase
      .from("store_stage_posters")
      .select("id, stage, subject, draft_image_path, published_image_path, alt_text, status, created_at, published_at")
      .order("created_at", { ascending: false })
      .limit(40);
    if (error) throw error;

    const rows = await Promise.all((data || []).map(async (row) => {
      if (row.status !== "draft" || !row.draft_image_path) return row;
      const { data: signed, error: signedError } = await storeSupabase.storage
        .from(DRAFT_BUCKET)
        .createSignedUrl(row.draft_image_path, 3600);
      if (signedError) throw signedError;
      return { ...row, signedUrl: signed?.signedUrl || "" };
    }));
    renderPosterCards(rows);
    message(status, "تم تحميل " + rows.length + " تصميم. التصميمات القديمة محفوظة ولا تُحذف عند الاستبدال.");
  } catch (error) {
    console.error("Stage poster load failed:", error);
    message(status, error.message || "تعذر تحميل البوسترات.", true);
  }
}

async function savePosterDraft(event) {
  event.preventDefault();
  const form = $("#stagePosterForm");
  const button = $("#stagePosterSaveDraft");
  const status = $("#stagePosterAdminStatus");
  const file = $("#stagePosterFile")?.files?.[0];
  const stage = $("#stagePosterStage")?.value;
  const subject = $("#stagePosterSubject")?.value.trim();
  const altText = $("#stagePosterAlt")?.value.trim();

  if (!file) return message(status, "اختر صورة PNG أولًا.", true);
  if (file.type !== "image/png" || !file.name.toLowerCase().endsWith(".png")) {
    return message(status, "المسموح حاليًا صورة PNG فقط لضمان توافق مخزن البوسترات.", true);
  }
  if (file.size > MAX_FILE_SIZE) return message(status, "حجم الصورة أكبر من 2 ميجابايت.", true);
  if (!subject || subject.length > 60 || !altText || altText.length < 3 || altText.length > 240) {
    return message(status, "اكتب المادة ووصفًا للصورة من 3 إلى 240 حرفًا.", true);
  }

  button.disabled = true;
  try {
    const user = await verifiedAdmin();
    const draftPath = user.id + "/" + crypto.randomUUID() + ".png";
    const { error: uploadError } = await storeSupabase.storage
      .from(DRAFT_BUCKET)
      .upload(draftPath, file, { contentType: "image/png", cacheControl: "3600", upsert: false });
    if (uploadError) throw uploadError;

    const { error: insertError } = await storeSupabase.from("store_stage_posters").insert({
      stage,
      subject,
      draft_image_path: draftPath,
      alt_text: altText,
      status: "draft",
      created_by: user.id
    });
    if (insertError) {
      await storeSupabase.storage.from(DRAFT_BUCKET).remove([draftPath]);
      throw insertError;
    }

    form.reset();
    const preview = $("#stagePosterLocalPreview");
    if (preview) { preview.removeAttribute("src"); preview.hidden = true; }
    message(status, "تم حفظ المسودة بشكل خاص. لن يراها العملاء حتى تضغط نشر بعد مراجعتها.");
    await loadAdminPosters();
  } catch (error) {
    console.error("Stage poster draft save failed:", error);
    message(status, error.message || "تعذر حفظ المسودة.", true);
  } finally {
    button.disabled = false;
  }
}

async function publishDraft(row, button) {
  const status = $("#stagePosterAdminStatus");
  const confirmed = window.confirm(
    "هل راجعت معاينة البوستر وتوافق على نشره بدل التصميم الحالي لنفس المادة والمرحلة؟\nسيبقى التصميم السابق محفوظًا في سجل التصاميم."
  );
  if (!confirmed) return;

  button.disabled = true;
  try {
    const user = await verifiedAdmin();
    const { data: draftBlob, error: downloadError } = await storeSupabase.storage
      .from(DRAFT_BUCKET)
      .download(row.draft_image_path);
    if (downloadError) throw downloadError;

    const publishedPath = user.id + "/" + crypto.randomUUID() + ".png";
    const { error: uploadError } = await storeSupabase.storage
      .from(PUBLIC_BUCKET)
      .upload(publishedPath, draftBlob, {
        contentType: "image/png",
        cacheControl: "3600",
        upsert: false
      });
    if (uploadError) throw uploadError;

    const { data: published, error: publishError } = await storeSupabase.rpc("publish_store_stage_poster", {
      p_poster_id: row.id,
      p_expected_stage: row.stage,
      p_expected_subject: row.subject,
      p_expected_draft_image_path: row.draft_image_path,
      p_expected_published_image_path: publishedPath,
      p_expected_alt_text: row.alt_text
    });
    if (publishError) throw publishError;
    if (published !== true) throw new Error("لم يتم نشر المسودة؛ ربما تغيرت أو لم تعد متاحة.");
    message(status, "تم نشر البوستر الجديد. التصميم السابق محفوظ في سجل التصاميم.");
    await loadAdminPosters();
  } catch (error) {
    console.error("Stage poster publish failed:", error);
    message(status, error.message || "تعذر نشر التصميم. لم نحذف أي تصميم سابق.", true);
  } finally {
    button.disabled = false;
  }
}

function setupAdminManager() {
  if (!$("#stagePosterManagerPanel")) return;
  $("#stagePosterForm")?.addEventListener("submit", savePosterDraft);
  $("#stagePosterRefresh")?.addEventListener("click", loadAdminPosters);
  $("#stagePosterAskToti")?.addEventListener("click", () => {
    window.dispatchEvent(new CustomEvent("toti:poster-brief", {
      detail: {
        stage: $("#stagePosterStage")?.value || "primary",
        subject: $("#stagePosterSubject")?.value.trim() || "إنجليزي",
        altText: $("#stagePosterAlt")?.value.trim() || ""
      }
    }));
  });
  $("#stagePosterFile")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    const preview = $("#stagePosterLocalPreview");
    if (!file || !preview) return;
    if (file.type !== "image/png") {
      message($("#stagePosterAdminStatus"), "اختر صورة PNG فقط.", true);
      event.target.value = "";
      preview.hidden = true;
      return;
    }
    preview.src = URL.createObjectURL(file);
    preview.hidden = false;
  });
  window.addEventListener("stage-posters:open", loadAdminPosters);
}

async function renderPublicPosters() {
  const section = $("#stagePostersSection");
  const grid = $("#stagePostersGrid");
  if (!section || !grid) return;
  try {
    const { data, error } = await storeSupabase
      .from("store_stage_posters")
      .select("id, stage, subject, published_image_path, alt_text, published_at")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(12);
    if (error) throw error;
    if (!data?.length) return;

    grid.replaceChildren();
    data.forEach((row) => {
      if (!row.published_image_path) return;
      const card = document.createElement("article");
      card.className = "stage-poster-public-card";
      const image = document.createElement("img");
      image.loading = "lazy";
      image.src = storeSupabase.storage.from(PUBLIC_BUCKET).getPublicUrl(row.published_image_path).data.publicUrl;
      image.alt = row.alt_text || ("بوستر " + row.subject);
      const caption = document.createElement("p");
      caption.textContent = row.subject + " — " + ({
        primary: "المرحلة الابتدائية",
        preparatory: "المرحلة الإعدادية",
        secondary: "المرحلة الثانوية"
      }[row.stage] || row.stage);
      card.append(image, caption);
      grid.append(card);
    });
    if (grid.children.length) section.hidden = false;
  } catch (error) {
    console.warn("Published stage posters are not available yet:", error);
  }
}

setupAdminManager();
renderPublicPosters();
