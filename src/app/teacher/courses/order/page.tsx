import Link from "next/link";
import { Header } from "@/components/Header";
import { TeacherCourseOrder } from "@/components/TeacherCourseOrder";
import { requireAdmin } from "@/lib/auth";
import { getAdminCampOptions } from "@/lib/cloud-course-data";
import { getAdminCourseOrderData } from "@/lib/teacher-course-order-data";

export default async function TeacherCourseOrderPage({ searchParams }: {
  searchParams: Promise<{ camp?: string }>;
}) {
  await requireAdmin();
  const query = await searchParams;
  const camps = await getAdminCampOptions({ newestFirst: true });
  const selectedCamp = camps.find((camp) => camp.id === query.camp) ?? camps[0] ?? null;
  const data = selectedCamp ? await getAdminCourseOrderData(selectedCamp.id) : null;
  return <main className="app-shell"><section className="screen with-top">
    <Header title="调整课程顺序" subtitle={selectedCamp?.name ?? "课程管理"}
      backHref={selectedCamp ? `/teacher/courses?camp=${encodeURIComponent(selectedCamp.id)}` : "/teacher/courses"} />
    <section className="hero"><p className="kicker">Course Order</p><h1>安排课程顺序。</h1>
      <p>拖动卡片或使用上下按钮。已解锁课程、Giorno 0 和空出的编号保持原位。</p>
    </section>
    {!selectedCamp ? <p className="notice">请先创建训练营。</p> : null}
    {data?.error ? <p className="notice" role="alert">课程排期暂时无法读取。</p> : null}
    {data?.camp && !data.error ? <TeacherCourseOrder camp={data.camp} courses={data.courses}
      meetings={data.meetings} initialNow={data.now} /> : null}
    {selectedCamp ? <Link className="button ghost" href={`/teacher/courses?camp=${encodeURIComponent(selectedCamp.id)}`}>返回课程管理</Link> : null}
  </section></main>;
}
