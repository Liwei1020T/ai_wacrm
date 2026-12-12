import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy Policy" };

// Owner to fill before going public: legal entity with registration number, and a privacy contact.
// Left empty, they are hidden (owner, 11 December 2026).
const OPERATOR = { name: "Art Sport", legal: "", contact: "" };
const entity = (open: string, close: string, none = "") => (OPERATOR.legal ? `${open}${OPERATOR.legal}${close}` : none);
const EFFECTIVE = "10 December 2026";

type Section = { title: string; body: string[] };
type Version = { id: string; label: string; heading: string; intro: string; sections: Section[] };

const VERSIONS: Version[] = [
  {
    id: "en",
    label: "English",
    heading: "Privacy Policy",
    intro: `This policy explains how ${OPERATOR.name}${entity(" (", ")")} handles personal data under Malaysia's Personal Data Protection Act 2010 (PDPA) when you contact us on WhatsApp or book a trial class. Effective ${EFFECTIVE}.`,
    sections: [
      { title: "Data we collect", body: [
        "Your WhatsApp number, profile name, and the messages and media you send us.",
        "Student details you give us: name, age, parent or guardian name, contact number, level and notes.",
        "Bookings: class, venue, date and time, attendance status, changes and cancellations.",
        "Your language preference and a short summary of earlier conversations so we can continue them.",
      ] },
      { title: "Why we use it", body: [
        "To answer enquiries about classes, prices and schedules.",
        "To book, change or cancel trial classes and send you confirmations.",
        "To tell the assigned coaches who is coming to their class.",
        "To keep records of our service and handle complaints.",
        "We do not use your data for marketing broadcasts.",
      ] },
      { title: "Automated replies", body: [
        "Some replies are written by an AI assistant using our approved class and price records. Our staff can read every conversation, take over at any time, and handle complaints, refunds and special requests personally. Ask for a person at any time.",
      ] },
      { title: "Children", body: [
        "Most of our students are children. We collect a child's details only from a parent or guardian, and only what is needed to arrange classes. Students aged 18 and above may book for themselves.",
      ] },
      { title: "Who we share it with", body: [
        "Our coaches, for the classes they teach.",
        "Service providers that run our systems on our instructions: WhatsApp / Meta for messaging, our hosting provider, and an AI service provider that generates draft replies. Some of these providers may process data outside Malaysia; we share only what each needs.",
        "Authorities, where the law requires it. We do not sell personal data.",
      ] },
      { title: "How long we keep it", body: [
        "We keep conversations, student and booking records while you are in contact with us and for our service records afterwards. You can ask us to delete them at any time, unless we must keep them by law.",
      ] },
      { title: "Your rights", body: [
        "You may ask to access or correct your data, withdraw consent, or ask us to stop processing or delete it. Contact us on WhatsApp; we reply within 21 days. Giving us student details is voluntary, but without them we cannot book a class.",
      ] },
      { title: "Security", body: [
        "Access is limited to authorised staff with their own accounts. Data is stored on access-controlled systems and backups are encrypted.",
      ] },
      { title: "Contact", body: [`${OPERATOR.contact}`] },
    ],
  },
  {
    id: "zh",
    label: "中文",
    heading: "隐私政策",
    intro: `本政策说明 ${OPERATOR.name}${entity("（", "）", " ")}在您通过 WhatsApp 联系我们或预约试课时，如何依照马来西亚《2010年个人资料保护法令》（PDPA）处理个人资料。生效日期：2026年12月10日。`,
    sections: [
      { title: "我们收集的资料", body: [
        "您的 WhatsApp 号码、头像名称，以及您发给我们的讯息和媒体。",
        "您提供的学生资料：姓名、年龄、家长或监护人姓名、联系电话、程度和备注。",
        "预约资料：班别、场馆、日期时间、出席状态、改期和取消记录。",
        "您的语言偏好，以及之前对话的简短摘要，方便接续沟通。",
      ] },
      { title: "使用目的", body: [
        "回答课程、价格和时间表的询问。",
        "预约、更改或取消试课，并发送确认讯息。",
        "通知负责的教练有哪些学生来上课。",
        "保存服务记录及处理投诉。",
        "我们不会把您的资料用于营销群发。",
      ] },
      { title: "自动回复", body: [
        "部分回复由 AI 助手根据我们审核过的课程和价格资料生成。工作人员可以查看所有对话、随时接手，投诉、退款和特殊要求由真人处理。您随时可以要求真人服务。",
      ] },
      { title: "儿童资料", body: [
        "我们大部分学生是儿童。儿童资料只向家长或监护人收集，且只收集安排课程所需的部分。18岁及以上的学生可自行预约。",
      ] },
      { title: "资料分享对象", body: [
        "负责相关课程的教练。",
        "按我们指示运作系统的服务商：WhatsApp / Meta（讯息）、主机服务商，以及生成回复草稿的 AI 服务商。部分服务商可能在马来西亚境外处理资料；我们只提供各自所需的资料。",
        "法律要求时的有关当局。我们不会出售个人资料。",
      ] },
      { title: "保存期限", body: [
        "在您与我们联系期间及之后作为服务记录，我们会保存对话、学生和预约记录。除非法律要求保留，您可随时要求删除。",
      ] },
      { title: "您的权利", body: [
        "您可要求查阅或更正资料、撤回同意，或要求我们停止处理或删除资料。请通过 WhatsApp 联系我们，我们会在21天内回复。提供学生资料属自愿，但没有这些资料我们无法安排课程。",
      ] },
      { title: "资料安全", body: [
        "只有获授权的工作人员可使用各自的账号查看资料。资料存放于有访问控制的系统，备份已加密。",
      ] },
      { title: "联系我们", body: [`${OPERATOR.contact}`] },
    ],
  },
  {
    id: "ms",
    label: "Bahasa Melayu",
    heading: "Dasar Privasi",
    intro: `Dasar ini menerangkan cara ${OPERATOR.name}${entity(" (", ")")} mengendalikan data peribadi di bawah Akta Perlindungan Data Peribadi 2010 (PDPA) apabila anda menghubungi kami melalui WhatsApp atau menempah kelas percubaan. Berkuat kuasa 10 Disember 2026.`,
    sections: [
      { title: "Data yang kami kumpul", body: [
        "Nombor WhatsApp, nama profil, serta mesej dan media yang anda hantar kepada kami.",
        "Butiran pelajar yang anda berikan: nama, umur, nama ibu bapa atau penjaga, nombor telefon, tahap dan catatan.",
        "Tempahan: kelas, tempat, tarikh dan masa, status kehadiran, perubahan dan pembatalan.",
        "Bahasa pilihan anda dan ringkasan pendek perbualan terdahulu supaya kami boleh menyambungnya.",
      ] },
      { title: "Tujuan penggunaan", body: [
        "Menjawab pertanyaan tentang kelas, harga dan jadual.",
        "Menempah, mengubah atau membatalkan kelas percubaan dan menghantar pengesahan.",
        "Memaklumkan jurulatih yang ditugaskan tentang pelajar yang hadir.",
        "Menyimpan rekod perkhidmatan dan mengendalikan aduan.",
        "Kami tidak menggunakan data anda untuk siaran pemasaran.",
      ] },
      { title: "Balasan automatik", body: [
        "Sebahagian balasan ditulis oleh pembantu AI berdasarkan rekod kelas dan harga yang telah kami luluskan. Kakitangan kami boleh membaca setiap perbualan, mengambil alih pada bila-bila masa, dan mengendalikan aduan, bayaran balik serta permintaan khas sendiri. Anda boleh meminta untuk bercakap dengan kakitangan pada bila-bila masa.",
      ] },
      { title: "Kanak-kanak", body: [
        "Kebanyakan pelajar kami ialah kanak-kanak. Kami mengumpul butiran kanak-kanak hanya daripada ibu bapa atau penjaga, dan hanya yang perlu untuk mengatur kelas. Pelajar berumur 18 tahun ke atas boleh menempah sendiri.",
      ] },
      { title: "Pihak yang menerima data", body: [
        "Jurulatih kami, bagi kelas yang mereka ajar.",
        "Penyedia perkhidmatan yang menjalankan sistem kami atas arahan kami: WhatsApp / Meta untuk mesej, penyedia hos, dan penyedia AI yang menjana draf balasan. Sesetengah penyedia mungkin memproses data di luar Malaysia; kami hanya berkongsi apa yang diperlukan.",
        "Pihak berkuasa, jika dikehendaki oleh undang-undang. Kami tidak menjual data peribadi.",
      ] },
      { title: "Tempoh simpanan", body: [
        "Kami menyimpan rekod perbualan, pelajar dan tempahan semasa anda berhubung dengan kami dan selepas itu sebagai rekod perkhidmatan. Anda boleh meminta kami memadamnya pada bila-bila masa, kecuali jika undang-undang mewajibkan kami menyimpannya.",
      ] },
      { title: "Hak anda", body: [
        "Anda boleh meminta akses atau pembetulan data, menarik balik persetujuan, atau meminta kami berhenti memproses atau memadam data. Hubungi kami melalui WhatsApp; kami akan membalas dalam 21 hari. Memberikan butiran pelajar adalah sukarela, tetapi tanpanya kami tidak dapat menempah kelas.",
      ] },
      { title: "Keselamatan", body: [
        "Akses terhad kepada kakitangan yang diberi kuasa dengan akaun masing-masing. Data disimpan dalam sistem berkawalan akses dan sandaran disulitkan.",
      ] },
      { title: "Hubungi kami", body: [`${OPERATOR.contact}`] },
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-foreground">
      <nav aria-label="Language" className="mb-8 flex gap-4 text-sm">
        {VERSIONS.map(v => (
          <a key={v.id} href={`#${v.id}`} className="text-primary hover:underline">{v.label}</a>
        ))}
      </nav>
      {VERSIONS.map(v => (
        <section key={v.id} id={v.id} lang={v.id} className="mb-16 scroll-mt-8">
          <h1 className="mb-3 text-2xl font-semibold">{v.heading}</h1>
          <p className="mb-6 text-muted-foreground">{v.intro}</p>
          {v.sections.filter(s => s.body[0]).map(s => (
            <div key={s.title} className="mb-6">
              <h2 className="mb-2 text-lg font-medium">{s.title}</h2>
              {s.body.length > 1
                ? <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{s.body.map(b => <li key={b}>{b}</li>)}</ul>
                : <p className="text-muted-foreground">{s.body[0]}</p>}
            </div>
          ))}
        </section>
      ))}
    </main>
  );
}
