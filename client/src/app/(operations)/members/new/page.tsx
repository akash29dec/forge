"use client";

import React from "react";
import { PageHeader } from "@/components/layout/page-header";
import { MemberAddWorkspace } from "@/components/members/member-add-workspace";

export default function NewMemberPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Add student"
        subtitle="Create a student profile with live branch duplicate screening"
        backHref="/members"
        backLabel="Students"
      />
      <MemberAddWorkspace />
    </div>
  );
}
