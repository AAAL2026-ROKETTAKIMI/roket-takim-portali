const TEAM_ROLES = ["Yazılım", "Elektronik", "Mekanik", "Aviyonik", "Tasarım", "Diğer"];
const IMAGE_BUCKET = "team-images";
const $ = id => document.getElementById(id);

const supabaseClient = window.supabase && window.ROKET_SUPABASE_URL && window.ROKET_SUPABASE_KEY
  ? window.supabase.createClient(window.ROKET_SUPABASE_URL, window.ROKET_SUPABASE_KEY)
  : null;

let currentUser = null;
let assistantHistory = [];
let selectedAttachmentFiles = [];
let attachmentPreviewUrls = [];
let shared = { profiles: [], posts: [], attendance: [] };
let teamDirectoryMembers = [];
let selectedTeamMemberPhoto = null;
let calendarDate = new Date();
let selectedDate = "";

function showAuth() {
  $("authScreen").hidden = false;
  $("appScreen").hidden = true;
  $("adminMenu").hidden = true;
  $("teamAssistant").hidden = true;
  $("assistantPanel").hidden = true;
  $("assistantToggle").setAttribute("aria-expanded", "false");
  while ($("assistantMessages").children.length > 1) {
    $("assistantMessages").lastElementChild.remove();
  }
}

function showAuthMessage(text, success = false) {
  $("authMessage").style.color = success ? "#23896c" : "";
  $("authMessage").textContent = text;
}

function errorText(error) {
  const message = error && error.message ? error.message : String(error || "Bilinmeyen hata");
  if (/invalid login credentials/i.test(message)) return "E-posta veya şifre hatalı.";
  if (/email not confirmed/i.test(message)) return "Önce e-posta adresindeki doğrulama bağlantısına tıkla.";
  if (/user already registered/i.test(message)) return "Bu e-posta adresiyle zaten hesap oluşturulmuş.";
  if (/email rate limit exceeded|over_email_send_rate_limit/i.test(message)) {
    return "Supabase'in e-posta gönderim sınırına ulaşıldı. Bir süre sonra tekrar dene. Kalıcı çözüm için Supabase Dashboard > Authentication > SMTP Settings bölümünde kendi SMTP sağlayıcını yapılandır.";
  }
  if (/too many requests|rate.?limit/i.test(message)) {
    return "Çok fazla istek gönderildi. Bir süre bekleyip tekrar dene.";
  }
  if (/duplicate key|unique constraint/i.test(message) && /username|profiles/i.test(message)) {
    return "Bu kullanıcı adı zaten kullanılıyor.";
  }
  if (/column .*?(presentation_path|presentation_name|attachments).* does not exist|could not find the .*?(presentation_path|presentation_name|attachments)/i.test(message)) {
    return "Dosya ekleri için veritabanı alanları bulunamadı. Güncel supabase-schema.sql dosyasını Supabase SQL Editor'da çalıştır.";
  }
  if (/relation .* does not exist|could not find the table|schema cache/i.test(message)) {
    return "Veritabanı tabloları henüz kurulmamış. supabase-schema.sql dosyasını Supabase SQL Editor'da çalıştır.";
  }
  if (/bucket not found|bucket .* not found/i.test(message)) {
    return "Dosya depolama alanı kurulmamış. Güncel supabase-schema.sql dosyasını Supabase SQL Editor'da çalıştır.";
  }
  if (/file size|payload too large|entity too large|maximum allowed size|exceeded the maximum/i.test(message)) {
    return "Dosya boyutu Supabase proje sınırını aşıyor. Supabase Storage ayarlarında proje ve bucket yükleme sınırlarını kontrol et.";
  }
  if (/failed to fetch|network/i.test(message)) {
    return "Sunucuya bağlanılamadı. İnternet ve Supabase proje ayarlarını kontrol et.";
  }
  return message;
}

function cleanUsername(value) {
  return value.trim().toLowerCase();
}

function isAdmin() {
  return Boolean(currentUser && currentUser.isAdmin);
}

function updateRole() {
  $("adminMenu").hidden = !isAdmin();
}

function profileFromRow(row, email) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    teamRole: row.team_role,
    isAdmin: row.is_admin,
    isApproved: row.is_approved,
    email
  };
}

function mapPost(row) {
  const profile = shared.profiles.find(item => item.id === row.user_id);
  const storedAttachments = Array.isArray(row.attachments) ? row.attachments : [];
  const attachmentRows = storedAttachments.length ? storedAttachments : [
    ...(row.image_path ? [{
      bucket: IMAGE_BUCKET,
      path: row.image_path,
      name: row.image_path.split("/").pop(),
      contentType: "image/*"
    }] : []),
    ...(row.presentation_path ? [{
      bucket: "team-files",
      path: row.presentation_path,
      name: row.presentation_name || row.presentation_path.split("/").pop(),
      contentType: ""
    }] : [])
  ];
  const attachments = attachmentRows.map(item => {
    const bucket = item.bucket === IMAGE_BUCKET ? IMAGE_BUCKET : "team-files";
    const isImage = bucket === IMAGE_BUCKET || (item.contentType || "").startsWith("image/");
    const file = supabaseClient.storage.from(bucket);
    const url = isImage
      ? file.getPublicUrl(item.path).data.publicUrl
      : file.getPublicUrl(item.path, { download: item.name || true }).data.publicUrl;
    return { ...item, bucket, isImage, url };
  });
  return {
    id: row.id,
    userId: row.user_id,
    author: profile ? profile.name : "Takım üyesi",
    date: row.date,
    title: row.title,
    description: row.description,
    attachments,
    createdAt: row.created_at
  };
}

function mapAttendance(row) {
  const profile = shared.profiles.find(item => item.id === row.user_id);
  return {
    id: row.id,
    userId: row.user_id,
    name: profile ? profile.name : "Takım üyesi",
    date: row.date,
    task: row.task,
    description: row.description
  };
}

function mapTeamDirectoryMember(row) {
  return {
    id: row.id,
    name: row.name,
    teamRole: row.team_role,
    prRoles: Array.isArray(row.pr_roles) ? row.pr_roles.filter(role => TEAM_ROLES.includes(role)) : [],
    imagePath: row.image_path,
    image: row.image_path
      ? supabaseClient.storage.from(IMAGE_BUCKET).getPublicUrl(row.image_path).data.publicUrl
      : ""
  };
}

async function loadSharedData() {
  const [profilesResult, postsResult, attendanceResult] = await Promise.all([
    supabaseClient.from("profiles").select("*").order("created_at"),
    supabaseClient.from("posts").select("*").order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabaseClient.from("attendance").select("*").order("date", { ascending: false })
  ]);
  const failure = profilesResult.error || postsResult.error || attendanceResult.error;
  if (failure) throw failure;

  shared.profiles = profilesResult.data;
  shared.posts = postsResult.data.map(mapPost);
  shared.attendance = attendanceResult.data.map(mapAttendance);
}

async function loadTeamDirectory() {
  const message = $("teamDirectoryMessageView");
  message.style.color = "";
  message.textContent = "Takım üyeleri yükleniyor...";
  try {
    const { data, error } = await supabaseClient
      .from("team_directory")
      .select("*")
      .order("created_at");
    if (error) throw error;

    teamDirectoryMembers = data.map(mapTeamDirectoryMember);
    renderTeamDirectory();
    message.textContent = "";
  } catch (error) {
    teamDirectoryMembers = [];
    renderTeamDirectory();
    $("teamDirectoryEmpty").hidden = true;
    message.textContent = /relation .* does not exist|could not find the table|schema cache/i.test(error && error.message)
      ? "Takım üyesi listesi kurulmamış. supabase-schema.sql dosyasını Supabase SQL Editor'da çalıştır."
      : errorText(error);
  }
}

async function openUserSession(authUser) {
  const { data, error } = await supabaseClient
    .from("profiles")
    .select("*")
    .eq("id", authUser.id)
    .single();

  if (error) throw error;

  if (!data.is_approved) {
    currentUser = null;
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) throw signOutError;
    throw new Error("Hesabın yönetici onayı bekliyor. Onaydan sonra tekrar giriş yapabilirsin.");
  }

  currentUser = profileFromRow(data, authUser.email);
  try {
    await loadSharedData();
  } catch (loadError) {
    currentUser = null;
    throw loadError;
  }
  showApp();
}

function showApp() {
  $("authScreen").hidden = true;
  $("appScreen").hidden = false;
  $("teamAssistant").hidden = false;
  $("sideName").textContent = currentUser.name;
  $("welcomeName").textContent = "Merhaba, " + currentUser.name;
  const initial = currentUser.name.trim().charAt(0).toUpperCase() || "R";
  $("sideAvatar").textContent = initial;
  $("topAvatar").textContent = initial;
  $("accountAvatar").textContent = initial;
  $("accountDisplayName").textContent = currentUser.name;
  $("accountUsername").textContent = "@" + currentUser.username;
  $("accountEmail").textContent = currentUser.email;
  $("profileName").value = currentUser.name;
  $("profileRole").value = currentUser.teamRole;
  $("accountRole").textContent = currentUser.teamRole;
  $("sideRole").textContent = isAdmin() ? "Yönetici" : currentUser.teamRole;
  $("workDate").value = new Date().toLocaleDateString("en-CA");
  updateRole();
  render();
  if (isAdmin()) renderAdmin();
}

function setAuthTab(tab) {
  const login = tab === "login";
  $("loginTab").classList.toggle("active", login);
  $("registerTab").classList.toggle("active", !login);
  $("loginTab").setAttribute("aria-selected", String(login));
  $("registerTab").setAttribute("aria-selected", String(!login));
  $("loginForm").hidden = !login;
  $("registerForm").hidden = login;
  showAuthMessage("");
}

$("loginTab").onclick = () => setAuthTab("login");
$("registerTab").onclick = () => setAuthTab("register");

document.querySelectorAll("[data-password-toggle]").forEach(button => {
  button.addEventListener("click", () => {
    const input = $(button.dataset.passwordToggle);
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    button.textContent = visible ? "Gizle" : "Göster";
    button.setAttribute("aria-label", visible ? "Şifreyi gizle" : "Şifreyi göster");
  });
});

$("registerForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabaseClient) {
    showAuthMessage("Supabase bağlantısı kurulamadı. supabase-config.js dosyasını kontrol et.");
    return;
  }

  const name = $("registerName").value.trim();
  const email = $("registerEmail").value.trim().toLowerCase();
  const teamRole = $("registerRole").value;
  const username = cleanUsername($("registerUsername").value);
  const password = $("registerPassword").value;
  const passwordConfirm = $("registerPasswordConfirm").value;

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    showAuthMessage("Kullanıcı adı 3-20 karakter olmalı; harf, rakam ve _ kullan.");
    return;
  }
  if (!TEAM_ROLES.includes(teamRole)) {
    showAuthMessage("Lütfen takımdaki görev alanını seç.");
    return;
  }
  if (password.length < 8) {
    showAuthMessage("Şifre en az 8 karakter olmalı.");
    return;
  }
  if (password !== passwordConfirm) {
    showAuthMessage("Şifreler birbiriyle eşleşmiyor.");
    return;
  }

  const submit = $("registerForm").querySelector('[type="submit"]');
  submit.disabled = true;
  showAuthMessage("Hesap oluşturuluyor...", true);
  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: {
        data: { name, username, team_role: teamRole },
        emailRedirectTo: window.location.protocol === "file:" ? undefined : window.location.href.split("#")[0]
      }
    });
    if (error) throw error;

    $("registerForm").reset();
    $("loginEmail").value = email;
    if (data.session && data.user) {
      await openUserSession(data.user);
      return;
    }
    setAuthTab("login");
    $("loginEmail").value = email;
    showAuthMessage("Hesabın oluşturuldu. E-postanı doğrula; yönetici onayından sonra giriş yapabilirsin.", true);
  } catch (error) {
    showAuthMessage(errorText(error));
  } finally {
    submit.disabled = false;
  }
});

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabaseClient) {
    showAuthMessage("Supabase bağlantısı kurulamadı. supabase-config.js dosyasını kontrol et.");
    return;
  }
  const email = $("loginEmail").value.trim().toLowerCase();
  const password = $("loginPassword").value;
  const submit = $("loginForm").querySelector('[type="submit"]');
  submit.disabled = true;
  showAuthMessage("Giriş yapılıyor...", true);
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await openUserSession(data.user);
    $("loginForm").reset();
    showAuthMessage("");
  } catch (error) {
    showAuthMessage(errorText(error));
  } finally {
    submit.disabled = false;
  }
});

async function restoreSession() {
  if (!supabaseClient) {
    showAuth();
    showAuthMessage("Supabase bağlantısı yüklenemedi. İnternet bağlantısını kontrol et.");
    return;
  }
  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      showAuth();
      return;
    }
    await openUserSession(data.session.user);
  } catch (error) {
    await supabaseClient.auth.signOut();
    showAuth();
    showAuthMessage(errorText(error));
  }
}

$("logoutBtn").onclick = async () => {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    alert(errorText(error));
    return;
  }
  currentUser = null;
  shared = { profiles: [], posts: [], attendance: [] };
  assistantHistory = [];
  $("profileForm").reset();
  $("loginForm").reset();
  showAuth();
};

$("profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const name = $("profileName").value.trim();
  const teamRole = $("profileRole").value;
  const currentPassword = $("currentPassword").value;
  const newPassword = $("newPassword").value;
  const confirmNewPassword = $("confirmNewPassword").value;
  const message = $("profileMessage");
  message.style.color = "";

  if (!name || !TEAM_ROLES.includes(teamRole)) {
    message.textContent = "Adını ve görev alanını kontrol et.";
    return;
  }
  if ((newPassword || confirmNewPassword) && newPassword.length < 8) {
    message.textContent = "Yeni şifre en az 8 karakter olmalı.";
    return;
  }
  if (newPassword !== confirmNewPassword) {
    message.textContent = "Yeni şifreler birbiriyle eşleşmiyor.";
    return;
  }

  const submit = $("profileForm").querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const { error: verifyError } = await supabaseClient.auth.signInWithPassword({
      email: currentUser.email,
      password: currentPassword
    });
    if (verifyError) throw new Error("Mevcut şifren doğru değil.");

    const { data, error } = await supabaseClient
      .from("profiles")
      .update({ name, team_role: teamRole })
      .eq("id", currentUser.id)
      .select("*")
      .single();
    if (error) throw error;

    if (newPassword) {
      const { error: passwordError } = await supabaseClient.auth.updateUser({ password: newPassword });
      if (passwordError) throw passwordError;
    }

    currentUser = profileFromRow(data, currentUser.email);
    await loadSharedData();
    $("currentPassword").value = "";
    $("newPassword").value = "";
    $("confirmNewPassword").value = "";
    message.style.color = "#23896c";
    message.textContent = newPassword
      ? "Profilin ve şifren güncellendi."
      : "Profil bilgilerin güncellendi.";
    showApp();
  } catch (error) {
    message.textContent = errorText(error);
  } finally {
    submit.disabled = false;
  }
});

function navigate(page) {
  const pages = ["home", "journal", "posts", "calendar", "technical", "account", "admin"];
  if (!pages.includes(page) || (page === "admin" && !isAdmin())) return;
  pages.forEach(item => { $(item + "Page").hidden = item !== page; });
  document.querySelectorAll(".side-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === page);
  });
  const titles = {
    home: "Genel bakış",
    journal: "Çalışma günlüğü",
    posts: "Takım paylaşımları",
    calendar: "Takım takvimi",
    technical: "Teknik bilgiler",
    account: "Hesap ayarları",
    admin: "Yönetici paneli"
  };
  $("pageTitle").textContent = titles[page];
  if (page === "posts") renderPosts($("allPosts"), true);
  if (page === "calendar") renderCalendar();
  if (page === "technical") {
    resetTeamMemberForm();
    setTeamDirectoryTab("list");
    loadTeamDirectory();
  }
  if (page === "admin") renderAdmin();
  if (page === "account") $("profileMessage").textContent = "";
}

document.querySelectorAll("[data-page]").forEach(button => {
  button.onclick = () => navigate(button.dataset.page);
});
document.querySelectorAll("[data-go]").forEach(button => {
  button.onclick = () => navigate(button.dataset.go);
});

$("teamDirectoryListTab").onclick = () => {
  resetTeamMemberForm();
  setTeamDirectoryTab("list");
};
$("teamDirectoryAddTab").onclick = () => {
  if (!isAdmin()) return;
  resetTeamMemberForm();
  setTeamDirectoryTab("form");
};
$("teamMemberCancel").onclick = () => {
  resetTeamMemberForm();
  setTeamDirectoryTab("list");
};

$("teamMemberPhoto").addEventListener("change", event => {
  const file = event.target.files[0];
  selectedTeamMemberPhoto = null;
  $("teamMemberPhotoPreview").hidden = true;
  if (!file) return;
  const allowedTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  if (!allowedTypes.includes(file.type)) {
    $("teamDirectoryMessage").textContent = "JPG, PNG, GIF veya WebP biçiminde fotoğraf seç.";
    event.target.value = "";
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    $("teamDirectoryMessage").textContent = "Fotoğraf en fazla 50 MB olabilir.";
    event.target.value = "";
    return;
  }
  selectedTeamMemberPhoto = file;
  const reader = new FileReader();
  reader.onload = () => {
    $("teamMemberPhotoPreview").src = reader.result;
    $("teamMemberPhotoPreview").hidden = false;
  };
  reader.readAsDataURL(file);
});

$("teamMemberForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!isAdmin() || !currentUser) return;

  const id = $("teamMemberId").value || crypto.randomUUID();
  const existing = teamDirectoryMembers.find(member => member.id === id);
  const name = $("teamMemberName").value.trim();
  const teamRole = $("teamMemberRole").value;
  const prRoles = [...document.querySelectorAll('input[name="teamMemberPr"]:checked')]
    .map(input => input.value)
    .filter(role => TEAM_ROLES.includes(role));
  const message = $("teamDirectoryMessage");
  message.style.color = "";
  message.textContent = "";
  if (!name || !TEAM_ROLES.includes(teamRole)) {
    message.textContent = "Adı ve görev alanını kontrol et.";
    return;
  }

  const submit = $("teamMemberSubmit");
  let uploadedPath = null;
  submit.disabled = true;
  try {
    let imagePath = existing ? existing.imagePath : null;
    if (selectedTeamMemberPhoto) {
      uploadedPath = `${currentUser.id}/team-directory/${id}-${crypto.randomUUID()}.${extensionFor(selectedTeamMemberPhoto)}`;
      const { error: uploadError } = await supabaseClient.storage
        .from(IMAGE_BUCKET)
        .upload(uploadedPath, selectedTeamMemberPhoto, { contentType: selectedTeamMemberPhoto.type });
      if (uploadError) throw uploadError;
      imagePath = uploadedPath;
    }

    const { data, error } = await supabaseClient
      .from("team_directory")
      .upsert({ id, name, team_role: teamRole, pr_roles: prRoles, image_path: imagePath })
      .select("*")
      .single();
    if (error) throw error;

    teamDirectoryMembers = teamDirectoryMembers.filter(member => member.id !== id);
    teamDirectoryMembers.push(mapTeamDirectoryMember(data));
    resetTeamMemberForm();
    setTeamDirectoryTab("list");
    renderTeamDirectory();
    $("teamDirectoryMessageView").style.color = "#23896c";
    $("teamDirectoryMessageView").textContent = existing ? "Takım üyesi güncellendi." : "Takım üyesi eklendi.";

    if (uploadedPath && existing && existing.imagePath) {
      const { error: removeError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove([existing.imagePath]);
      if (removeError) {
        $("teamDirectoryMessageView").style.color = "";
        $("teamDirectoryMessageView").textContent = "Bilgiler kaydedildi ancak eski fotoğraf silinemedi: " + errorText(removeError);
      }
    }
  } catch (error) {
    if (uploadedPath) {
      const { error: cleanupError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove([uploadedPath]);
      if (cleanupError) console.error("Yüklenen takım fotoğrafı temizlenemedi:", cleanupError);
    }
    message.textContent = errorText(error);
  } finally {
    submit.disabled = false;
  }
});

const ATTACHMENT_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odp: "application/vnd.oasis.opendocument.presentation",
  key: "application/vnd.apple.keynote",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  zip: "application/zip"
};
const MAX_ATTACHMENT_SIZE = 50 * 1024 * 1024;

function extensionFor(file) {
  const filenameExtension = file.name.includes(".")
    ? file.name.split(".").pop().toLocaleLowerCase("tr")
    : "";
  if (Object.prototype.hasOwnProperty.call(ATTACHMENT_TYPES, filenameExtension)) return filenameExtension;
  return Object.keys(ATTACHMENT_TYPES).find(extension => ATTACHMENT_TYPES[extension] === file.type) || "file";
}

function attachmentContentType(file) {
  return ATTACHMENT_TYPES[extensionFor(file)] || file.type || "application/octet-stream";
}

function clearAttachmentPreview() {
  attachmentPreviewUrls.forEach(url => URL.revokeObjectURL(url));
  attachmentPreviewUrls = [];
  $("attachmentPreview").replaceChildren();
  $("attachmentPreview").hidden = true;
}

$("workAttachments").addEventListener("change", event => {
  clearAttachmentPreview();
  selectedAttachmentFiles = [...event.target.files];
  if (selectedAttachmentFiles.some(file => !Object.prototype.hasOwnProperty.call(ATTACHMENT_TYPES, extensionFor(file)))) {
    alert("Seçilen dosyalardan biri desteklenmiyor. JPG, PNG, GIF, WebP, PDF, PPT, PPTX, ODP, KEY, DOC, DOCX veya ZIP seç.");
    selectedAttachmentFiles = [];
    event.target.value = "";
    return;
  }
  if (selectedAttachmentFiles.some(file => file.size > MAX_ATTACHMENT_SIZE)) {
    alert("Her dosya en fazla 50 MB olabilir.");
    selectedAttachmentFiles = [];
    event.target.value = "";
    return;
  }

  selectedAttachmentFiles.forEach(file => {
    const item = document.createElement("div");
    item.className = "attachment-preview-item";
    if (attachmentContentType(file).startsWith("image/")) {
      const image = document.createElement("img");
      const url = URL.createObjectURL(file);
      attachmentPreviewUrls.push(url);
      image.src = url;
      image.alt = file.name;
      item.appendChild(image);
    }
    const name = document.createElement("span");
    name.textContent = file.name;
    item.appendChild(name);
    $("attachmentPreview").appendChild(item);
  });
  $("attachmentPreview").hidden = selectedAttachmentFiles.length === 0;
});

$("postForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser) return;
  const date = $("workDate").value;
  const title = $("workTitle").value.trim();
  const description = $("workDescription").value.trim();
  if (!date || !title || !description) return;
  if (date > new Date().toLocaleDateString("en-CA")) {
    $("postMessage").textContent = "Gelecek bir tarih için çalışma kaydedemezsin.";
    return;
  }

  const submit = $("postForm").querySelector('[type="submit"]');
  const uploadedAttachments = [];
  submit.disabled = true;
  try {
    const id = crypto.randomUUID();
    for (const file of selectedAttachmentFiles) {
      const contentType = attachmentContentType(file);
      const bucket = contentType.startsWith("image/") ? IMAGE_BUCKET : "team-files";
      const path = `${currentUser.id}/${id}/${crypto.randomUUID()}.${extensionFor(file)}`;
      const { error: uploadError } = await supabaseClient.storage
        .from(bucket)
        .upload(path, file, { contentType });
      if (uploadError) throw uploadError;
      uploadedAttachments.push({ bucket, path, name: file.name, contentType });
    }

    const postValues = { id, user_id: currentUser.id, date, title, description };
    if (uploadedAttachments.length) postValues.attachments = uploadedAttachments;
    const { data, error } = await supabaseClient
      .from("posts")
      .insert(postValues)
      .select("*")
      .single();
    if (error) throw error;

    shared.posts.unshift(mapPost(data));
    $("postForm").reset();
    $("workDate").value = new Date().toLocaleDateString("en-CA");
    clearAttachmentPreview();
    selectedAttachmentFiles = [];
    $("postMessage").style.color = "#23896c";
    $("postMessage").textContent = "Çalışman takımla paylaşıldı.";
    render();
  } catch (error) {
    for (const bucket of [IMAGE_BUCKET, "team-files"]) {
      const paths = uploadedAttachments.filter(item => item.bucket === bucket).map(item => item.path);
      if (paths.length) {
        const { error: cleanupError } = await supabaseClient.storage.from(bucket).remove(paths);
        if (cleanupError) console.error("Yüklenen dosyalar temizlenemedi:", cleanupError);
      }
    }
    $("postMessage").style.color = "";
    $("postMessage").textContent = errorText(error);
  } finally {
    submit.disabled = false;
  }
});

function formatDate(value) {
  return new Date(value + "T12:00:00").toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

function createPostCard(post) {
  const card = document.createElement("article");
  card.className = "post-card";
  post.attachments.filter(item => item.isImage).forEach(item => {
    const imageLink = document.createElement("a");
    imageLink.className = "post-image-link";
    imageLink.href = item.url;
    imageLink.target = "_blank";
    imageLink.rel = "noopener noreferrer";
    imageLink.setAttribute("aria-label", `Fotoğrafı yeni sekmede aç: ${item.name || post.title}`);
    const image = document.createElement("img");
    image.className = "post-image";
    image.src = item.url;
    image.alt = item.name || `Çalışma fotoğrafı: ${post.title}`;
    imageLink.appendChild(image);
    card.appendChild(imageLink);
  });

  const body = document.createElement("div");
  body.className = "post-body";
  const date = document.createElement("span");
  date.className = "post-date";
  date.textContent = formatDate(post.date);
  const title = document.createElement("h3");
  title.textContent = post.title;
  const description = document.createElement("p");
  description.textContent = post.description;
  body.append(date, title, description);
  post.attachments.filter(item => !item.isImage).forEach(item => {
    const presentationLink = document.createElement("a");
    presentationLink.className = "post-download";
    presentationLink.href = item.url;
    presentationLink.download = item.name || "dosya";
    presentationLink.setAttribute("aria-label", `${item.name || "Dosyayı"} indir`);
    presentationLink.textContent = `⇩ ${item.name || "Dosyayı indir"}`;
    body.appendChild(presentationLink);
  });
  const footer = document.createElement("div");
  footer.className = "post-footer";
  const author = document.createElement("span");
  author.textContent = "👤 " + post.author;
  footer.appendChild(author);
  if (currentUser && (currentUser.id === post.userId || isAdmin())) {
    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-btn";
    deleteButton.textContent = "Sil";
    deleteButton.onclick = () => deletePost(post.id);
    footer.appendChild(deleteButton);
  }
  body.appendChild(footer);
  card.appendChild(body);
  return card;
}

function renderPosts(container, applyFilters = false) {
  let posts = shared.posts;
  if (applyFilters) {
    const search = $("searchInput").value.trim().toLocaleLowerCase("tr");
    const date = $("filterDate").value;
    posts = posts.filter(post =>
      (post.title.toLocaleLowerCase("tr").includes(search) ||
        post.author.toLocaleLowerCase("tr").includes(search)) &&
      (!date || post.date === date)
    );
  }
  container.replaceChildren(...posts.map(createPostCard));
  if (container.id === "allPosts") $("emptyMessage").hidden = posts.length !== 0;
}

function renderTeamDirectory() {
  const grid = $("teamDirectoryGrid");
  grid.replaceChildren();
  $("teamDirectoryCount").textContent = `${teamDirectoryMembers.length} KİŞİ`;
  $("teamDirectoryEmpty").hidden = teamDirectoryMembers.length > 0;
  $("teamDirectoryTabs").hidden = !isAdmin();

  if (!isAdmin()) {
    $("teamDirectoryListPanel").hidden = false;
    $("teamDirectoryFormPanel").hidden = true;
  }

  teamDirectoryMembers.forEach(member => {
    const card = document.createElement("article");
    card.className = "team-member-card";

    const photo = document.createElement("div");
    photo.className = "team-member-photo";
    if (member.image) {
      const image = document.createElement("img");
      image.src = member.image;
      image.alt = member.name;
      photo.appendChild(image);
    } else {
      photo.textContent = member.name.trim().split(/\s+/).slice(0, 2)
        .map(part => part.charAt(0).toLocaleUpperCase("tr"))
        .join("");
    }

    const body = document.createElement("div");
    body.className = "team-member-body";
    const name = document.createElement("h4");
    name.textContent = member.name;
    const role = document.createElement("span");
    role.className = "team-member-role";
    role.textContent = member.teamRole;
    body.append(name, role);
    if (member.prRoles.length) {
      const pr = document.createElement("div");
      pr.className = "team-member-pr";
      pr.textContent = `PR: ${member.prRoles.join(", ")}`;
      body.appendChild(pr);
    }

    if (isAdmin()) {
      const actions = document.createElement("div");
      actions.className = "team-member-actions";
      const editButton = document.createElement("button");
      editButton.className = "text-btn";
      editButton.type = "button";
      editButton.textContent = "Düzenle";
      editButton.onclick = () => editTeamDirectoryMember(member.id);
      const deleteButton = document.createElement("button");
      deleteButton.className = "delete-btn";
      deleteButton.type = "button";
      deleteButton.textContent = "Sil";
      deleteButton.onclick = () => deleteTeamDirectoryMember(member.id);
      actions.append(editButton, deleteButton);
      body.appendChild(actions);
    }

    card.append(photo, body);
    grid.appendChild(card);
  });
}

function setTeamDirectoryTab(tab) {
  if (!isAdmin() && tab !== "list") return;
  const showForm = tab === "form";
  $("teamDirectoryListPanel").hidden = showForm;
  $("teamDirectoryFormPanel").hidden = !showForm;
  $("teamDirectoryListTab").classList.toggle("active", !showForm);
  $("teamDirectoryAddTab").classList.toggle("active", showForm);
  $("teamDirectoryListTab").setAttribute("aria-selected", String(!showForm));
  $("teamDirectoryAddTab").setAttribute("aria-selected", String(showForm));
}

function resetTeamMemberForm() {
  $("teamMemberForm").reset();
  $("teamMemberId").value = "";
  document.querySelectorAll('input[name="teamMemberPr"]').forEach(input => { input.checked = false; });
  $("teamMemberPhotoPreview").src = "";
  $("teamMemberPhotoPreview").hidden = true;
  $("teamMemberSubmit").textContent = "Kişiyi ekle";
  $("teamMemberCancel").hidden = true;
  $("teamMemberFormTitle").textContent = "Yeni kişi ekle";
  $("teamDirectoryMessage").style.color = "";
  $("teamDirectoryMessage").textContent = "";
  selectedTeamMemberPhoto = null;
}

function editTeamDirectoryMember(id) {
  if (!isAdmin()) return;
  const member = teamDirectoryMembers.find(item => item.id === id);
  if (!member) return;
  resetTeamMemberForm();
  $("teamMemberId").value = member.id;
  $("teamMemberName").value = member.name;
  $("teamMemberRole").value = member.teamRole;
  document.querySelectorAll('input[name="teamMemberPr"]').forEach(input => {
    input.checked = member.prRoles.includes(input.value);
  });
  $("teamMemberFormTitle").textContent = "Kişi bilgilerini düzenle";
  $("teamMemberSubmit").textContent = "Değişiklikleri kaydet";
  $("teamMemberCancel").hidden = false;
  if (member.image) {
    $("teamMemberPhotoPreview").src = member.image;
    $("teamMemberPhotoPreview").hidden = false;
  }
  setTeamDirectoryTab("form");
}

async function deleteTeamDirectoryMember(id) {
  if (!isAdmin()) return;
  const member = teamDirectoryMembers.find(item => item.id === id);
  if (!member || !confirm(member.name + " takım listesinden silinsin mi?")) return;

  const { error } = await supabaseClient.from("team_directory").delete().eq("id", id);
  if (error) {
    $("teamDirectoryMessageView").textContent = errorText(error);
    return;
  }

  teamDirectoryMembers = teamDirectoryMembers.filter(item => item.id !== id);
  renderTeamDirectory();
  $("teamDirectoryMessageView").style.color = "#23896c";
  $("teamDirectoryMessageView").textContent = "Takım üyesi silindi.";
  if (member.imagePath) {
    const { error: imageError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove([member.imagePath]);
    if (imageError) {
      $("teamDirectoryMessageView").style.color = "";
      $("teamDirectoryMessageView").textContent = "Üye silindi ancak fotoğrafı silinemedi: " + errorText(imageError);
    }
  }
}

async function deletePost(id) {
  const post = shared.posts.find(item => item.id === id);
  if (!post || !currentUser || (post.userId !== currentUser.id && !isAdmin())) return;
  if (!confirm(`“${post.title}” başlıklı paylaşım silinsin mi?`)) return;
  const { error } = await supabaseClient.from("posts").delete().eq("id", id);
  if (error) {
    alert(errorText(error));
    return;
  }
  shared.posts = shared.posts.filter(item => item.id !== id);
  for (const bucket of [IMAGE_BUCKET, "team-files"]) {
    const paths = post.attachments.filter(item => item.bucket === bucket).map(item => item.path);
    if (paths.length) {
      const { error: attachmentError } = await supabaseClient.storage.from(bucket).remove(paths);
      if (attachmentError) alert("Çalışma silindi ancak bazı ekler silinemedi: " + errorText(attachmentError));
    }
  }
  render();
}

function render() {
  const days = new Set(shared.posts.map(post => post.date));
  $("totalPosts").textContent = shared.posts.length;
  $("totalDays").textContent = days.size;
  $("totalMembers").textContent = shared.profiles.filter(profile => profile.isApproved).length;
  renderPosts($("homePosts"));
  renderPosts($("allPosts"), true);
}

$("searchInput").addEventListener("input", () => renderPosts($("allPosts"), true));
$("filterDate").addEventListener("change", () => renderPosts($("allPosts"), true));

function getAttendance() {
  return shared.attendance;
}

$("attendanceBtn").onclick = async () => {
  if (!currentUser) return;
  const task = $("taskSelect").value;
  const description = $("taskDescription").value.trim();
  if (!task || !description) {
    $("attendanceMessage").textContent = "Lütfen görevini ve açıklamanı yaz.";
    return;
  }
  const date = new Date().toLocaleDateString("en-CA");
  const { data, error } = await supabaseClient
    .from("attendance")
    .upsert(
      { user_id: currentUser.id, date, task, description },
      { onConflict: "user_id,date" }
    )
    .select("*")
    .single();
  if (error) {
    $("attendanceMessage").textContent = errorText(error);
    return;
  }
  const updated = mapAttendance(data);
  shared.attendance = shared.attendance.filter(item =>
    item.userId !== currentUser.id || item.date !== date
  );
  shared.attendance.unshift(updated);
  $("attendanceMessage").style.color = "#23896c";
  $("attendanceMessage").textContent = "Bugünkü katılımın ortak takvime kaydedildi.";
  renderCalendar();
  renderAdmin();
};

function dateKey(year, month, day) {
  return [
    year,
    String(month + 1).padStart(2, "0"),
    String(day).padStart(2, "0")
  ].join("-");
}

function renderCalendar() {
  const year = calendarDate.getFullYear();
  const month = calendarDate.getMonth();
  $("monthTitle").textContent = calendarDate.toLocaleDateString("tr-TR", {
    month: "long",
    year: "numeric"
  });
  const grid = $("calendarGrid");
  grid.replaceChildren();
  ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"].forEach(day => {
    const heading = document.createElement("div");
    heading.textContent = day;
    heading.className = "calendar-weekday";
    grid.appendChild(heading);
  });

  const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const today = new Date().toLocaleDateString("en-CA");
  for (let index = 0; index < firstDay; index++) grid.appendChild(document.createElement("div"));
  for (let day = 1; day <= days; day++) {
    const key = dateKey(year, month, day);
    const count = shared.attendance.filter(record => record.date === key).length;
    const button = document.createElement("button");
    button.className = "calendar-day";
    button.type = "button";
    if (count) button.classList.add("has-attendance");
    if (key === today) button.classList.add("today");
    if (key === selectedDate) button.classList.add("selected");
    const number = document.createElement("span");
    number.textContent = day;
    const info = document.createElement("small");
    info.textContent = count ? count + " üye" : "";
    button.append(number, info);
    button.onclick = () => {
      selectedDate = key;
      renderCalendar();
      showAttendance(key);
    };
    grid.appendChild(button);
  }
}

function showAttendance(date) {
  $("selectedDateTitle").textContent = formatDate(date);
  const list = $("attendanceList");
  list.replaceChildren();
  const records = getAttendance().filter(record => record.date === date);
  if (!records.length) {
    list.textContent = "Bu gün için katılım kaydı bulunmuyor.";
    return;
  }
  records.forEach(record => {
    const row = document.createElement("div");
    row.className = "attendance-item";
    const name = document.createElement("strong");
    name.textContent = record.name;
    const task = document.createElement("small");
    task.textContent = record.task + " · " + record.description;
    row.append(name, task);
    list.appendChild(row);
  });
}

$("prevMonth").onclick = () => {
  calendarDate.setMonth(calendarDate.getMonth() - 1);
  renderCalendar();
};
$("nextMonth").onclick = () => {
  calendarDate.setMonth(calendarDate.getMonth() + 1);
  renderCalendar();
};

async function deleteMember(user) {
  if (!isAdmin() || user.id === currentUser.id || user.isAdmin) return;
  if (!confirm(user.name + " hesabı ve takım kayıtları silinsin mi?")) return;
  const imagePaths = shared.posts
    .filter(post => post.userId === user.id)
    .flatMap(post => post.attachments.filter(item => item.bucket === IMAGE_BUCKET).map(item => item.path));
  const presentationPaths = shared.posts
    .filter(post => post.userId === user.id)
    .flatMap(post => post.attachments.filter(item => item.bucket === "team-files").map(item => item.path));
  const { error } = await supabaseClient.rpc("admin_delete_member", {
    target_user_id: user.id
  });
  if (error) {
    alert(errorText(error));
    return;
  }
  if (imagePaths.length) {
    const { error: imageError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove(imagePaths);
    if (imageError) alert("Üye silindi ancak bazı görseller silinemedi: " + errorText(imageError));
  }
  if (presentationPaths.length) {
    const { error: presentationError } = await supabaseClient.storage.from("team-files").remove(presentationPaths);
    if (presentationError) alert("Üye silindi ancak bazı dosyalar silinemedi: " + errorText(presentationError));
  }
  try {
    await loadSharedData();
    render();
    renderAdmin();
  } catch (refreshError) {
    alert(errorText(refreshError));
  }
}

async function approveMember(user, button) {
  if (!isAdmin() || user.isApproved || user.isAdmin) return;
  button.disabled = true;
  try {
    const { error } = await supabaseClient.rpc("approve_team_member", {
      target_user_id: user.id
    });
    if (error) throw error;
    await loadSharedData();
    render();
    renderAdmin();
  } catch (error) {
    alert(errorText(error));
    button.disabled = false;
  }
}

async function rejectMember(user, button) {
  if (!isAdmin() || user.isApproved || user.isAdmin) return;
  if (!confirm(`${user.name} adlı hesabı reddedip silmek istiyor musun?`)) return;
  button.disabled = true;
  try {
    const { error } = await supabaseClient.rpc("admin_delete_member", {
      target_user_id: user.id
    });
    if (error) throw error;
    await loadSharedData();
    render();
    renderAdmin();
  } catch (error) {
    alert(errorText(error));
    button.disabled = false;
  }
}

function renderAdmin() {
  if (!isAdmin()) return;
  const approvedProfiles = shared.profiles.filter(user => user.isApproved);
  const pendingProfiles = shared.profiles.filter(user => !user.isApproved);
  $("adminMembers").textContent = approvedProfiles.length;
  $("adminAttendance").textContent = shared.attendance.length;
  $("adminPosts").textContent = shared.posts.length;

  const pendingList = $("pendingMembers");
  pendingList.replaceChildren();
  $("noPendingMembers").hidden = pendingProfiles.length !== 0;
  pendingProfiles.forEach(user => {
    const row = document.createElement("div");
    row.className = "member-row";
    const name = document.createElement("span");
    name.textContent = `${user.name} (@${user.username}) · ${user.teamRole}`;
    const actions = document.createElement("div");
    actions.className = "member-row-actions";
    const approveButton = document.createElement("button");
    approveButton.className = "admin-approve";
    approveButton.textContent = "Onayla";
    approveButton.onclick = () => approveMember(user, approveButton);
    const rejectButton = document.createElement("button");
    rejectButton.className = "admin-reject";
    rejectButton.textContent = "Reddet";
    rejectButton.onclick = () => rejectMember(user, rejectButton);
    actions.append(approveButton, rejectButton);
    row.append(name, actions);
    pendingList.appendChild(row);
  });

  const memberList = $("memberList");
  memberList.replaceChildren();
  approvedProfiles.forEach(user => {
    const row = document.createElement("div");
    row.className = "member-row";
    const name = document.createElement("span");
    name.textContent = `${user.name} (@${user.username}) · ${user.teamRole}`;
    row.appendChild(name);
    if (user.id !== currentUser.id && !user.isAdmin) {
      const button = document.createElement("button");
      button.className = "admin-delete";
      button.textContent = "Üyeyi sil";
      button.onclick = () => deleteMember(user);
      row.appendChild(button);
    }
    memberList.appendChild(row);
  });

  const attendanceList = $("adminAttendanceList");
  attendanceList.replaceChildren();
  shared.attendance.slice(0, 30).forEach(record => {
    const row = document.createElement("div");
    row.className = "attendance-item";
    const name = document.createElement("strong");
    name.textContent = record.name + " · " + formatDate(record.date);
    const task = document.createElement("small");
    task.textContent = record.task + " — " + record.description;
    row.append(name, task);
    attendanceList.appendChild(row);
  });
}

function addAssistantMessage(text, role, status = false) {
  const message = document.createElement("p");
  message.className = `assistant-message assistant-message-${role}${status ? " assistant-message-status" : ""}`;
  message.textContent = text;
  $("assistantMessages").appendChild(message);
  $("assistantMessages").scrollTop = $("assistantMessages").scrollHeight;
  return message;
}

function setAssistantOpen(open) {
  $("assistantPanel").hidden = !open;
  $("assistantToggle").setAttribute("aria-expanded", String(open));
  $("assistantToggle").setAttribute("aria-label", open ? "Roket Takımı AI sohbetini kapat" : "Roket Takımı AI sohbetini aç");
  if (open) $("assistantQuestion").focus();
}

async function assistantErrorMessage(error) {
  const response = error && error.context;
  if (response && typeof response.json === "function") {
    let payload = null;
    try {
      payload = await response.json();
    } catch (parseError) {
      console.error("AI hata yanıtı okunamadı:", parseError);
    }
    if (response.status === 404) return "AI servisi Supabase'e henüz yüklenmemiş.";
    if (response.status === 429) return "Saatlik AI soru sınırına ulaştın. Bir süre sonra tekrar dene.";
    if (payload && payload.error) return payload.error;
  }
  return errorText(error);
}

$("assistantToggle").addEventListener("click", () => {
  setAssistantOpen($("assistantPanel").hidden);
});
$("assistantClose").addEventListener("click", () => setAssistantOpen(false));
$("assistantForm").addEventListener("submit", async event => {
  event.preventDefault();
  const question = $("assistantQuestion").value.trim();
  if (!question || !currentUser || !supabaseClient) return;

  $("assistantQuestion").value = "";
  addAssistantMessage(question, "user");
  assistantHistory.push({ role: "user", text: question });
  const typing = addAssistantMessage("Düşünüyorum...", "bot", true);
  const send = $("assistantSend");
  send.disabled = true;
  try {
    const messages = assistantHistory.slice(-10);
    if (messages[0] && messages[0].role === "assistant") messages.shift();
    const { data, error } = await supabaseClient.functions.invoke("team-assistant", {
      body: { messages }
    });
    if (error) throw new Error(await assistantErrorMessage(error));
    if (!data || typeof data.answer !== "string" || !data.answer.trim()) {
      throw new Error("AI boş bir yanıt verdi. Lütfen tekrar dene.");
    }
    assistantHistory.push({ role: "assistant", text: data.answer });
    typing.className = "assistant-message assistant-message-bot";
    typing.textContent = data.answer;
  } catch (error) {
    typing.className = "assistant-message assistant-message-bot";
    typing.textContent = error.message || "Yanıt alınamadı. Lütfen tekrar dene.";
    assistantHistory.pop();
  } finally {
    send.disabled = false;
    $("assistantQuestion").focus();
    $("assistantMessages").scrollTop = $("assistantMessages").scrollHeight;
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("assistantPanel").hidden) setAssistantOpen(false);
});

restoreSession();
