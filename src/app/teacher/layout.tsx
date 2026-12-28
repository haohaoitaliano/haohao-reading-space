import { TeacherNumberInputScope } from "@/components/TeacherNumberInputScope";

export default function TeacherLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <TeacherNumberInputScope>{children}</TeacherNumberInputScope>;
}
