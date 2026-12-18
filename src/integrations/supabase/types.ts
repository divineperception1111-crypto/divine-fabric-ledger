export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      invoice_items: {
        Row: {
          cgst: number
          description: string
          gst_rate: number
          hsn: string | null
          id: string
          igst: number
          invoice_id: string
          quantity: number
          rate: number
          sgst: number
          taxable_amount: number
          total: number
          unit: string
        }
        ComputedFields: never
        Insert: {
          cgst?: number
          description: string
          gst_rate?: number
          hsn?: string | null
          id?: string
          igst?: number
          invoice_id: string
          quantity?: number
          rate?: number
          sgst?: number
          taxable_amount?: number
          total?: number
          unit?: string
        }
        Update: {
          cgst?: number
          description?: string
          gst_rate?: number
          hsn?: string | null
          id?: string
          igst?: number
          invoice_id?: string
          quantity?: number
          rate?: number
          sgst?: number
          taxable_amount?: number
          total?: number
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          cgst: number
          created_at: string
          doc_type: string
          file_path: string | null
          id: string
          igst: number
          invoice_date: string
          invoice_number: string
          itc_eligible: boolean
          notes: string | null
          order_ref: string | null
          other_charges: number
          place_of_supply: string | null
          sgst: number
          source: string | null
          taxable_amount: number
          total: number
          user_id: string
          vendor_gstin: string | null
          vendor_name: string
        }
        ComputedFields: never
        Insert: {
          cgst?: number
          created_at?: string
          doc_type?: string
          file_path?: string | null
          id?: string
          igst?: number
          invoice_date: string
          invoice_number: string
          itc_eligible?: boolean
          notes?: string | null
          order_ref?: string | null
          other_charges?: number
          place_of_supply?: string | null
          sgst?: number
          source?: string | null
          taxable_amount?: number
          total?: number
          user_id?: string
          vendor_gstin?: string | null
          vendor_name: string
        }
        Update: {
          cgst?: number
          created_at?: string
          doc_type?: string
          file_path?: string | null
          id?: string
          igst?: number
          invoice_date?: string
          invoice_number?: string
          itc_eligible?: boolean
          notes?: string | null
          order_ref?: string | null
          other_charges?: number
          place_of_supply?: string | null
          sgst?: number
          source?: string | null
          taxable_amount?: number
          total?: number
          user_id?: string
          vendor_gstin?: string | null
          vendor_name?: string
        }
        Relationships: []
      }
      materials: {
        Row: {
          area_cm2: number | null
          category: string
          color: string | null
          cost_per_cm: number | null
          cost_per_cm2: number | null
          cost_per_m: number | null
          created_at: string
          for_stash: boolean
          id: string
          image_path: string | null
          in_design: boolean
          invoice_id: string | null
          length_m: number | null
          name: string
          notes: string | null
          purchase_date: string | null
          quantity: number
          stash_pushed_at: string | null
          stash_status: string
          supplier: string | null
          total_cost: number
          unit: string
          user_id: string
          width_cm: number | null
        }
        ComputedFields: never
        Insert: {
          area_cm2?: number | null
          category?: string
          color?: string | null
          cost_per_cm?: number | null
          cost_per_cm2?: number | null
          cost_per_m?: number | null
          created_at?: string
          for_stash?: boolean
          id?: string
          image_path?: string | null
          in_design?: boolean
          invoice_id?: string | null
          length_m?: number | null
          name: string
          notes?: string | null
          purchase_date?: string | null
          quantity?: number
          stash_pushed_at?: string | null
          stash_status?: string
          supplier?: string | null
          total_cost?: number
          unit?: string
          user_id?: string
          width_cm?: number | null
        }
        Update: {
          area_cm2?: number | null
          category?: string
          color?: string | null
          cost_per_cm?: number | null
          cost_per_cm2?: number | null
          cost_per_m?: number | null
          created_at?: string
          for_stash?: boolean
          id?: string
          image_path?: string | null
          in_design?: boolean
          invoice_id?: string | null
          length_m?: number | null
          name?: string
          notes?: string | null
          purchase_date?: string | null
          quantity?: number
          stash_pushed_at?: string | null
          stash_status?: string
          supplier?: string | null
          total_cost?: number
          unit?: string
          user_id?: string
          width_cm?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "materials_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
