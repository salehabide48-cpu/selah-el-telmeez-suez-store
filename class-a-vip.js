// PINNED CAMPAIGN COMPONENT: do not remove or fold into generic teacher rewards. See docs/CLASS-A-VIP-CAMPAIGN.md.
function createClassAVipCard() {
  const card = document.createElement("article");
  card.className = "class-a-vip-card";
  card.setAttribute("aria-labelledby", "classAVipTitle");

  const eyebrow = document.createElement("span");
  eyebrow.className = "class-a-vip-eyebrow";
  eyebrow.textContent = "برنامج الولاء الحصري للمدرسين";

  const title = document.createElement("h3");
  title.id = "classAVipTitle";
  title.textContent = "Class A – VIP";

  const intro = document.createElement("p");
  intro.className = "class-a-vip-intro";
  intro.textContent = "عند تحقيق 400 نسخة، ينضم المدرس إلى فئة VIP ويحصل على امتيازات البرنامج الحصري:";

  const benefits = document.createElement("ul");
  [
    "Day Use في العين السخنة خلال شهر يوليو.",
    "اختيار هدية قيمة ومميزة للمدرس من مجموعة هدايا VIP، أعلى قيمة من هدايا البرنامج العادي بما فيها البوتشرات والسبائك.",
    "اختيار هدايا لـ 400 طالب.",
    "امتحانات مقدمة من شركة سلاح التلميذ.",
    "تقييم التجربة والرحلة والهدايا بعد انتهاء البرنامج."
  ].forEach(label => {
    const item = document.createElement("li");
    item.textContent = label;
    benefits.append(item);
  });

  const note = document.createElement("small");
  note.className = "class-a-vip-note";
  note.textContent = "برنامج Class A مستقل عن برنامج الهدايا والمكافآت العادي.";

  const contact = document.createElement("a");
  contact.className = "btn class-a-vip-cta";
  contact.href = "https://wa.me/201011887967?text=" + encodeURIComponent("مرحبًا، أرغب في الاستفسار عن التسجيل في برنامج Class A VIP للمدرسين، وشروط اختيار هدية المدرس وهدايا 400 طالب.");
  contact.target = "_blank";
  contact.rel = "noopener";
  contact.textContent = "استفسر عن التسجيل";

  card.append(eyebrow, title, intro, benefits, note, contact);
  return card;
}
